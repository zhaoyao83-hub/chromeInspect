document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('openPanelBtn').addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const targetTabId = tab?.id;

    // 打开 Network 面板页面
    chrome.tabs.create({
      url: chrome.runtime.getURL('src/panel/panel.html') + '?tabId=' + (targetTabId || ''),
    });
  });
});
