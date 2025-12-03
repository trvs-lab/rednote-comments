// content.js

console.log("小红书评论抓取助手: Content Script Loaded");

let isProcessing = false;
let stopRequested = false;
let startTime = 0;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "scrape_comments") {
    if (isProcessing) {
      sendResponse({ success: false, message: "正在抓取中，请稍候..." });
      return true;
    }

    isProcessing = true;
    stopRequested = false;
    startTime = Date.now();

    startScrapingProcess()
      .then((data) => {
        isProcessing = false;
        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        sendResponse({ success: true, count: data.length, data: data, duration: duration, stopped: stopRequested });
      })
      .catch((err) => {
        isProcessing = false;
        sendResponse({ success: false, message: err.message });
      });

    return true;
  }

  if (request.action === "stop_scraping") {
      stopRequested = true;
      reportStatus("正在停止中...");
  }
});

function reportStatus(message) {
  try {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    chrome.runtime.sendMessage({ action: "status_update", message: message, elapsed: elapsed });
  } catch (e) { }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function startScrapingProcess() {
  reportStatus("准备开始抓取...");

  await autoScrollAndExpand();

  if (stopRequested) {
      reportStatus("抓取已手动停止，正在整理数据...");
  } else {
      reportStatus("正在提取评论数据...");
  }

  const comments = extractComments();
  return comments;
}

function getScrollContainer() {
  const commentsContainer = document.querySelector('.comments-container');
  if (!commentsContainer) return window;

  let parent = commentsContainer.parentElement;
  while (parent) {
    const style = window.getComputedStyle(parent);
    const overflowY = style.overflowY;
    const isScrollable = overflowY === 'auto' || overflowY === 'scroll';

    if (isScrollable && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }

    if (parent === document.body) break;
    parent = parent.parentElement;
  }
  return window;
}

async function autoScrollAndExpand() {
  let previousHeight = 0;
  let noChangeCount = 0;
  // Increased tolerance for "stuck" states
  const MAX_NO_CHANGE = 15;
  // Increased max pages to support very long comment sections
  const MAX_ITERATIONS = 1000;

  const scrollContainer = getScrollContainer();
  const isWindow = scrollContainer === window;

  reportStatus(isWindow ? "全屏模式" : "弹窗模式");

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    if (stopRequested) break;

    reportStatus(`翻页中... (${i + 1})`);

    // 1. Scroll Down
    if (isWindow) {
      window.scrollTo(0, document.body.scrollHeight);
    } else {
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
    }

    // 2. Wait loop (Content Load)
    // Check frequently to see if height changed
    for (let w = 0; w < 8; w++) { // Wait up to 1.6s normally
        if (stopRequested) break;
        await sleep(200);
        let currentH = isWindow ? document.body.scrollHeight : scrollContainer.scrollHeight;
        if (currentH !== previousHeight) {
            break;
        }
    }

    if (stopRequested) break;

    // --- Recursive Expand Loop ---
    // Only do this if we are NOT stuck yet, OR periodically to catch up?
    // To save time, we can do this every time.
    let expandPass = 0;
    const MAX_EXPAND_PASSES = 200; // High limit as requested by user

    while (expandPass < MAX_EXPAND_PASSES) {
        if (stopRequested) break;

        // Scan
        const classSelectors = ['.show-more', '.reply-expand', '.expand-replies'];
        const classCandidates = Array.from(document.querySelectorAll(classSelectors.join(',')));

        const textCandidates = [];
        try {
            const xpath = `//*[contains(text(), "展开") or contains(text(), "更多回复") or contains(text(), "条回复")]`;
            const result = document.evaluate(xpath, document.body, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let k = 0; k < result.snapshotLength; k++) {
                let node = result.snapshotItem(k);
                const txt = node.innerText.trim();
                if (txt.length < 30 && !txt.includes("收起") && (txt.includes("展开") || txt.includes("回复"))) {
                    textCandidates.push(node);
                }
            }
        } catch(e) {}

        const allCandidates = new Set([...classCandidates, ...textCandidates]);

        if (allCandidates.size === 0) {
            break;
        }

        reportStatus(`展开 ${allCandidates.size} 处回复... (第 ${expandPass + 1} 轮)`);

        let clickedCount = 0;
        for (const btn of allCandidates) {
            if (stopRequested) break;
            try {
                const rect = btn.getBoundingClientRect();
                const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(btn).display !== 'none';

                if (isVisible) {
                    btn.click();
                    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    clickedCount++;
                }
            } catch(e){}
        }

        if (clickedCount === 0) {
            break;
        }

        await sleep(1000);
        expandPass++;
    }

    if (stopRequested) break;

    // Check for "THE END"
    const endContainer = document.querySelector('.end-container');
    if (endContainer && endContainer.innerText.includes('THE END')) {
      reportStatus("已到达底部");
      break;
    }

    // Check for scroll stop / Stuck Logic
    let currentHeight = isWindow ? document.body.scrollHeight : scrollContainer.scrollHeight;

    if (currentHeight === previousHeight) {
      noChangeCount++;

      reportStatus(`等待加载... (${noChangeCount}/${MAX_NO_CHANGE})`);

      // Enhanced Stuck Recovery: "Jiggle" the scroll
      // Sometimes just sitting at the bottom doesn't trigger the IntersectionObserver.
      // We need to scroll UP a bit, then back DOWN.

      if (noChangeCount >= 2) {
          // Calculate how much to scroll up. Increase intensity as we get more stuck.
          const backScroll = 300 + (noChangeCount * 100);

          reportStatus(`尝试触发加载... (上滑 ${backScroll}px)`);

          if (isWindow) {
            window.scrollBy(0, -backScroll);
            await sleep(800); // Wait for event to register
            window.scrollTo(0, document.body.scrollHeight); // Slam back down
          } else {
            scrollContainer.scrollTop -= backScroll;
            await sleep(800);
            scrollContainer.scrollTop = scrollContainer.scrollHeight;
          }

          // Wait extra time for load after jiggle
          await sleep(1000);
      }

      if (noChangeCount >= MAX_NO_CHANGE) {
        reportStatus("似乎没有更多内容了，停止翻页。");
        break;
      }
    } else {
      noChangeCount = 0;
    }
    previousHeight = currentHeight;
  }
}

function extractComments() {
  const container = document.querySelector('.comments-container');
  if (!container) {
    return [];
  }

  const allCommentItems = container.querySelectorAll('.comment-item');

  const seenSignatures = new Set();
  const comments = [];
  let idCounter = 1;

  allCommentItems.forEach((el) => {
    const parsed = parseCommentNode(el);
    if (parsed) {
      const signature = `${parsed.nickname}|${parsed.content}|${parsed.date_location}`;

      if (!seenSignatures.has(signature)) {
        seenSignatures.add(signature);
        parsed.id = idCounter++;
        comments.push(parsed);
      }
    }
  });

  return comments;
}

function parseCommentNode(el) {
    const nameEl = el.querySelector('.name');
    const contentEl = el.querySelector('.note-text, .content');
    const infoEl = el.querySelector('.info');
    const likeEl = el.querySelector('.like-count, .like-wrapper .count, .interactions .like');

    let nickname = nameEl ? nameEl.innerText.trim() : "";
    let content = contentEl ? contentEl.innerText.trim() : "";
    let date_location = "";
    let likes = "0";

    if (infoEl) {
       let text = infoEl.innerText.replace(/回复/g, '').trim();
       const parts = text.split(/\s+/);
       const cleanParts = [];

       for (const p of parts) {
           if (!p) continue;
           if (p === "赞") continue;
           if (/^\d+$/.test(p)) continue;
           cleanParts.push(p);
       }
       date_location = cleanParts.join(' ');
    }

    if (likeEl) {
        const txt = likeEl.innerText.trim();
        likes = (txt === "赞" || txt === "") ? "0" : txt;
    } else if (infoEl) {
        const txt = infoEl.innerText.trim();
        const parts = txt.split(/\s+/);
        const lastPart = parts[parts.length - 1];
        if (/^\d+$/.test(lastPart)) {
            likes = lastPart;
        } else if (lastPart === "赞") {
            likes = "0";
        }
    }

    if (nickname === "展开" || content.includes("条回复")) return null;
    if (!content && !nickname) return null;

    return { nickname, content, date_location, likes };
}
