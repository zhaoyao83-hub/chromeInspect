document.addEventListener('DOMContentLoaded', () => {
  const autoInspect = document.getElementById('autoInspect');
  const highlightColor = document.getElementById('highlightColor');
  const colorValue = document.getElementById('colorValue');
  const showElementInfo = document.getElementById('showElementInfo');
  const saveBtn = document.getElementById('saveBtn');
  const saveStatus = document.getElementById('saveStatus');

  // 数据保存相关
  const saveToFile = document.getElementById('saveToFile');
  const directorySection = document.getElementById('directorySection');
  const directoryPath = document.getElementById('directoryPath');
  const selectDirBtn = document.getElementById('selectDirBtn');
  const fileNamingHint = document.getElementById('fileNamingHint');

  let directoryHandle = null;

  // 文件名提示
  fileNamingHint.textContent = '文件名格式: {scheme}_{host}{path}__{method}.json (特殊字符替换为_)';

  // 加载已保存的设置
  chrome.storage.local.get('settings', ({ settings }) => {
    if (settings) {
      autoInspect.checked = settings.autoInspect || false;
      highlightColor.value = settings.highlightColor || '#1a73e8';
      colorValue.textContent = settings.highlightColor || '#1a73e8';
      showElementInfo.checked = settings.showElementInfo !== false;
      saveToFile.checked = settings.saveToFile || false;
      directorySection.style.display = saveToFile.checked ? 'block' : 'none';
      if (settings.directoryName) {
        directoryPath.textContent = settings.directoryName;
      }
    }
  });

  // 颜色选择器更新
  highlightColor.addEventListener('input', () => {
    colorValue.textContent = highlightColor.value;
  });

  // 数据保存开关
  saveToFile.addEventListener('change', () => {
    directorySection.style.display = saveToFile.checked ? 'block' : 'none';
  });

  // 选择目录
  selectDirBtn.addEventListener('click', async () => {
    try {
      directoryHandle = await window.showDirectoryPicker();
      directoryPath.textContent = directoryHandle.name;
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('选择目录失败:', err);
        directoryPath.textContent = '选择失败，请重试';
      }
    }
  });

  // 保存设置
  saveBtn.addEventListener('click', async () => {
    // 如果启用了文件保存且有目录句柄，先持久化句柄权限
    if (saveToFile.checked && directoryHandle) {
      try {
        // 验证权限是否仍然有效
        const opts = { mode: 'readwrite' };
        await directoryHandle.requestPermission(opts);
      } catch (err) {
        // 权限可能已过期，忽略
        console.warn('目录权限验证失败:', err);
      }
    }

    const settings = {
      autoInspect: autoInspect.checked,
      highlightColor: highlightColor.value,
      showElementInfo: showElementInfo.checked,
      saveToFile: saveToFile.checked,
      directoryName: directoryHandle ? directoryHandle.name : (directoryPath.textContent !== '未选择目录' ? directoryPath.textContent : ''),
    };

    // 如果有目录句柄，存储到 IndexedDB（跨 context 持久化）
    if (saveToFile.checked && directoryHandle) {
      await storeDirectoryHandle(directoryHandle);
    }

    chrome.storage.local.set({ settings }, () => {
      saveStatus.textContent = '✓ 设置已保存';
      saveStatus.classList.add('visible');
      setTimeout(() => {
        saveStatus.classList.remove('visible');
      }, 2000);
    });
  });

  /**
   * 将 FileSystemDirectoryHandle 持久化到 IndexedDB
   * 以便在 background service worker 中使用
   */
  async function storeDirectoryHandle(handle) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('ChromeInspectFS', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('handles');
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(handle, 'saveDir');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  }
});
