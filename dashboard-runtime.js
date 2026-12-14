/* Browser resources shared by the dashboard views. Data snapshots live for
   the page lifetime. Rendered controls and chart instances have shorter lives. */
(() => {
  'use strict';

  function viewAssets() {
    const byView = new Map(), pending = new Map();
    for (const marker of document.querySelectorAll('script[data-view-src]')) {
      for (const view of marker.dataset.views.split(/\s+/)) {
        if (!byView.has(view)) byView.set(view, []);
        byView.get(view).push(marker.dataset);
      }
    }

    function request({viewSrc, viewGlobal, viewIntegrity}) {
      if (pending.has(viewGlobal)) return pending.get(viewGlobal);
      const loading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = viewSrc;
        if (viewIntegrity) script.integrity = viewIntegrity;
        script.onload = () => {
          script.remove();
          if (window[viewGlobal]) resolve();
          else reject(new Error('Missing ' + viewGlobal));
        };
        script.onerror = () => {
          script.remove();
          reject(new Error('Cannot load ' + viewSrc));
        };
        document.body.appendChild(script);
      }).finally(() => pending.delete(viewGlobal));
      pending.set(viewGlobal, loading);
      return loading;
    }

    // Synchronous fast path for the portable file and already opened tabs.
    return function loadView(view) {
      const missing = byView.get(view)?.filter(asset => !window[asset.viewGlobal]);
      return missing?.length ? Promise.all(missing.map(request)) : null;
    };
  }

  function chartRegistry() {
    const charts = new Map();
    function dispose(id) {
      const chart = charts.get(id);
      if (!chart) return;
      charts.delete(id);
      chart.dispose();
    }
    function clear() {
      for (const id of charts.keys()) dispose(id);
    }
    function mount(id, option, onPoint) {
      const element = document.getElementById(id);
      if (!element) return;
      dispose(id);
      element.innerHTML = '';
      const chart = window.echarts.init(element, null, {renderer: 'svg'});
      charts.set(id, chart);
      chart.setOption(option);
      if (onPoint) chart.on('click', onPoint);
      return chart;
    }
    function resize() {
      for (const instance of charts.values()) instance.resize();
    }
    // A view can replace its own markup without changing the route, e.g.
    // when the training setup gives way to a running clock.
    if (window.MutationObserver) {
      const observer = new MutationObserver(records => {
        if (!charts.size || !records.some(record => record.removedNodes.length)) return;
        for (const [id, instance] of charts) {
          if (!instance.getDom().isConnected) dispose(id);
        }
      });
      observer.observe(document.getElementById('views'), {childList: true, subtree: true});
    }
    return {mount, clear, dispose, resize};
  }

  window.SamuraiRuntime = {viewAssets, chartRegistry};
})();
