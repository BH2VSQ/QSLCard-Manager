const waitForImage = (image, timeoutMs) => {
  if (image.complete) return Promise.resolve();

  return new Promise((resolve) => {
    let timer;
    const finish = () => {
      window.clearTimeout(timer);
      image.removeEventListener('load', finish);
      image.removeEventListener('error', finish);
      resolve();
    };

    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
    timer = window.setTimeout(finish, timeoutMs);
  });
};

const waitForPrintAssets = async (doc) => {
  const waits = Array.from(doc.images || []).map((image) => waitForImage(image, 8000));

  if (doc.fonts?.ready) {
    waits.push(Promise.race([
      doc.fonts.ready,
      new Promise((resolve) => window.setTimeout(resolve, 8000)),
    ]));
  }

  await Promise.all(waits);
};

/**
 * 在当前页面内创建隐藏 iframe 并调用浏览器原生打印界面。
 * 打印界面关闭后 Promise 才会完成，调用方随后询问用户是否确认打印成功。
 *
 * 不同浏览器对 iframe 打印的 afterprint 事件派发目标并不完全一致，
 * 因此同时监听 iframe 和宿主页面，并使用打印预览关闭后的窗口焦点恢复作为兜底。
 */
export const printHtmlInCurrentPage = (htmlContent, { title = '标签打印' } = {}) => new Promise((resolve, reject) => {
  if (typeof htmlContent !== 'string' || !htmlContent.trim()) {
    reject(new Error('打印内容为空'));
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.title = title;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  Object.assign(iframe.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '1px',
    height: '1px',
    border: '0',
    pointerEvents: 'none',
    zIndex: '-1',
  });

  let settled = false;
  let printStarted = false;
  let pageBlurredDuringPrint = false;
  let printTimeout;
  let printMediaQuery;
  let hostPrintMediaQuery;

  let printWindow = null;
  const onAfterPrint = () => finish();
  const onPageBlur = () => {
    if (printStarted) pageBlurredDuringPrint = true;
  };
  const onPageFocus = () => {
    if (printStarted && pageBlurredDuringPrint) finish();
  };
  const onPrintMediaChange = (event) => {
    if (printStarted && !event.matches) finish();
  };

  const cleanup = () => {
    window.clearTimeout(printTimeout);
    window.removeEventListener('afterprint', onAfterPrint);
    window.removeEventListener('blur', onPageBlur);
    window.removeEventListener('focus', onPageFocus);
    if (printWindow) {
      printWindow.removeEventListener('afterprint', onAfterPrint);
    }
    [printMediaQuery, hostPrintMediaQuery].forEach((query) => {
      if (!query) return;
      if (typeof query.removeEventListener === 'function') {
        query.removeEventListener('change', onPrintMediaChange);
      } else if (typeof query.removeListener === 'function') {
        query.removeListener(onPrintMediaChange);
      }
    });
    iframe.remove();
  };

  const fail = (error) => {
    if (settled) return;
    settled = true;
    cleanup();
    reject(error instanceof Error ? error : new Error(String(error)));
  };

  function finish() {
    if (settled) return;
    settled = true;
    cleanup();
    resolve();
  }

  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument;
    const frameWindow = iframe.contentWindow;
    printWindow = frameWindow;
    if (!doc || !frameWindow) {
      throw new Error('无法初始化页面内打印区域');
    }

    // 不同浏览器可能把 iframe 打印结束事件派发给子窗口或顶层窗口。
    frameWindow.addEventListener('afterprint', onAfterPrint);
    window.addEventListener('afterprint', onAfterPrint);
    window.addEventListener('blur', onPageBlur);
    window.addEventListener('focus', onPageFocus);

    const addPrintMediaListener = (query) => {
      if (!query) return;
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', onPrintMediaChange);
      } else if (typeof query.addListener === 'function') {
        query.addListener(onPrintMediaChange);
      }
    };

    if (typeof frameWindow.matchMedia === 'function') {
      printMediaQuery = frameWindow.matchMedia('print');
      addPrintMediaListener(printMediaQuery);
    }
    if (typeof window.matchMedia === 'function') {
      hostPrintMediaQuery = window.matchMedia('print');
      addPrintMediaListener(hostPrintMediaQuery);
    }

    // 标签模板使用站点根路径加载字体，因此明确设置 base URL。
    const htmlWithBase = /<head\b[^>]*>/i.test(htmlContent)
      ? htmlContent.replace(/<head\b[^>]*>/i, (headTag) => `${headTag}<base href="${window.location.origin}/">`)
      : htmlContent;

    doc.open();
    doc.write(htmlWithBase);
    doc.close();

    Promise.resolve()
      .then(() => waitForPrintAssets(doc))
      .then(() => new Promise((resolveFrame) => window.requestAnimationFrame(resolveFrame)))
      .then(() => {
        if (settled || !iframe.isConnected) return;
        frameWindow.focus();
        printStarted = true;
        frameWindow.print();
      })
      .catch(fail);

    // 超时仅用于避免永久挂起，不会删除队列任务。若浏览器没有派发任何结束信号，
    // 会显示错误提示并保留任务，用户可刷新队列后重新尝试。
    printTimeout = window.setTimeout(() => {
      fail(new Error('未能检测到打印界面关闭。打印任务已保留，请关闭打印预览后刷新队列再试。'));
    }, 10 * 60 * 1000);
  } catch (error) {
    fail(error);
  }
});
