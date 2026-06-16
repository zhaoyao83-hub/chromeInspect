// DevTools 面板逻辑
document.addEventListener('DOMContentLoaded', () => {
  const selectorInput = document.getElementById('selectorInput');
  const selectBtn = document.getElementById('selectBtn');
  const elementInfo = document.getElementById('elementInfo');

  // 获取页面统计
  chrome.devtools.inspectedWindow.eval(
    `({
      total: document.querySelectorAll('*').length,
      links: document.querySelectorAll('a').length,
      images: document.querySelectorAll('img').length,
      scripts: document.querySelectorAll('script').length,
    })`,
    (result, isException) => {
      if (!isException && result) {
        document.getElementById('statTotal').textContent = result.total;
        document.getElementById('statLinks').textContent = result.links;
        document.getElementById('statImages').textContent = result.images;
        document.getElementById('statScripts').textContent = result.scripts;
      }
    }
  );

  // 选择元素
  selectBtn.addEventListener('click', () => {
    const selector = selectorInput.value.trim();
    if (!selector) return;

    chrome.devtools.inspectedWindow.eval(
      `(() => {
        const el = document.querySelector('${selector.replace(/'/g, "\\'")}');
        if (!el) return { error: '未找到元素' };
        return {
          tagName: el.tagName.toLowerCase(),
          id: el.id || '(无)',
          className: el.className || '(无)',
          textContent: el.textContent.substring(0, 200),
          width: el.offsetWidth,
          height: el.offsetHeight,
          attributes: Array.from(el.attributes).map(a => a.name + '="' + a.value + '"').join(', '),
        };
      })()`,
      (result, isException) => {
        if (isException || result.error) {
          elementInfo.innerHTML = `<p style="color:#f48771;">${result?.error || '执行出错'}</p>`;
        } else {
          elementInfo.innerHTML = `
            <p><strong>标签：</strong>&lt;${result.tagName}&gt;</p>
            <p><strong>ID：</strong>${result.id}</p>
            <p><strong>Class：</strong>${result.className}</p>
            <p><strong>尺寸：</strong>${result.width} × ${result.height}</p>
            <p><strong>文本：</strong>${result.textContent || '(空)'}</p>
            <p><strong>属性：</strong>${result.attributes || '(无)'}</p>
          `;
        }
      }
    );
  });

  // 回车键触发选择
  selectorInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') selectBtn.click();
  });
});
