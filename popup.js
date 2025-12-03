document.addEventListener('DOMContentLoaded', () => {
  const scrapeBtn = document.getElementById('scrapeBtn');
  const stopBtn = document.getElementById('stopBtn');
  const exportBtn = document.getElementById('exportBtn');
  const statusDiv = document.getElementById('status');
  const resultArea = document.getElementById('result-area');

  let scrapedData = [];
  let currentTabId = null;

  // Listen for status updates from content script
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "status_update") {
      const timeText = request.elapsed ? ` [${request.elapsed}s]` : "";
      statusDiv.textContent = `${request.message}${timeText}`;
      statusDiv.style.color = "blue";
    }
  });

  scrapeBtn.addEventListener('click', async () => {
    statusDiv.textContent = "正在连接页面...";
    statusDiv.style.color = "blue";
    scrapeBtn.disabled = true;
    scrapeBtn.style.display = 'none'; // Hide start button
    stopBtn.style.display = 'block';    // Show stop button

    resultArea.style.display = 'none';
    exportBtn.style.display = 'none';

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      currentTabId = tab.id;

      if (!tab.url.includes("xiaohongshu.com")) {
        statusDiv.textContent = "请在小红书页面使用此插件";
        statusDiv.style.color = "red";
        resetUI();
        return;
      }

      // Send message to content script
      chrome.tabs.sendMessage(tab.id, { action: "scrape_comments" }, (response) => {
        if (chrome.runtime.lastError) {
          statusDiv.textContent = "无法连接到页面，请刷新页面后重试。";
          statusDiv.style.color = "red";
          resetUI();
          return;
        }

        if (response && response.success) {
          scrapedData = response.data;
          const duration = response.duration || "";
          const stoppedMsg = response.stopped ? "(已手动停止) " : "";
          statusDiv.textContent = `${stoppedMsg}完成！共抓取 ${response.count} 条评论 (耗时 ${duration}s)`;
          statusDiv.style.color = "green";

          // Show preview
          const previewText = scrapedData.map(c => `${c.id}. [${c.nickname}] ${c.content.substring(0, 20)}...`).join('\n');
          resultArea.value = previewText;
          resultArea.style.display = 'block';

          if (response.count > 0) {
            exportBtn.style.display = 'block';
          }
        } else {
          statusDiv.textContent = response.message || "抓取失败";
          statusDiv.style.color = "red";
        }
        resetUI();
      });
    } catch (err) {
      statusDiv.textContent = "发生错误: " + err.message;
      resetUI();
    }
  });

  stopBtn.addEventListener('click', () => {
      if (currentTabId) {
          chrome.tabs.sendMessage(currentTabId, { action: "stop_scraping" });
          stopBtn.disabled = true;
          stopBtn.innerText = "正在停止...";
      }
  });

  function resetUI() {
      scrapeBtn.disabled = false;
      scrapeBtn.style.display = 'block';
      stopBtn.style.display = 'none';
      stopBtn.disabled = false;
      stopBtn.innerText = "停止抓取";
  }

  exportBtn.addEventListener('click', () => {
    if (scrapedData.length === 0) return;

    // Convert to CSV
    const bom = "\uFEFF"; // BOM for Excel to read UTF-8 correctly
    let csvContent = bom + "ID,用户名,评论内容,时间和地点,点赞数\n";

    scrapedData.forEach(row => {
      // Escape quotes in CSV
      const safeName = (row.nickname || "").replace(/"/g, '""');
      const safeContent = (row.content || "").replace(/"/g, '""');
      const safeInfo = (row.date_location || "").replace(/"/g, '""');
      const safeLikes = (row.likes || "0").replace(/"/g, '""');

      csvContent += `${row.id},"${safeName}","${safeContent}","${safeInfo}","${safeLikes}"\n`;
    });

    // Create download link
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    const date = new Date().toISOString().slice(0,10);
    link.setAttribute("download", `xhs_comments_${date}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  });
});
