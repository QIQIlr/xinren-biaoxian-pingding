// 在看板页面里留个记号，让网页知道小助手已经装好；再把网页的请求转给后台，把结果转回来
document.documentElement.dataset.nvHelper = '1';
window.addEventListener('message', (e) => {
  const m = e.data;
  if (e.source !== window || !m || m.to !== 'nv-helper') return;
  const back = (r) => window.postMessage(Object.assign({}, r, { from: 'nv-helper', id: m.id }), location.origin);
  try {
    chrome.runtime.sendMessage({ link: m.link, names: m.names, known: m.known }, (r) => back(chrome.runtime.lastError || !r ? { error: 'slow' } : r));
  } catch (x) { back({ error: 'slow' }); }      // 小助手刚更新过，要刷新网页才能用
});
