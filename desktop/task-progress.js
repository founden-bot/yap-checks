(() => {
  function text(element, value) { if (element.textContent !== value) element.textContent = value; }
  window.renderTaskProgress = (id, value) => {
    const host = document.getElementById(id);
    host.hidden = !value;
    if (!value) return;
    if (!host.firstElementChild) {
      host.classList.add('task-progress');
      const heading = document.createElement('div'); heading.className = 'task-progress-heading';
      const title = document.createElement('strong'); title.className = 'task-progress-title'; title.id = id + '-title';
      title.setAttribute('role', 'status');
      const metric = document.createElement('span'); metric.className = 'task-progress-metric';
      heading.append(title, metric);
      const bar = document.createElement('div'); bar.className = 'task-progress-bar'; bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-labelledby', title.id);
      const fill = document.createElement('span'); fill.className = 'task-progress-fill'; bar.append(fill);
      const detail = document.createElement('p'); detail.className = 'task-progress-detail'; detail.id = id + '-detail'; detail.setAttribute('role', 'status');
      bar.setAttribute('aria-describedby', detail.id);
      host.append(heading, bar, detail);
    }
    host.dataset.state = value.state || 'working';
    text(host.querySelector('.task-progress-title'), value.title);
    text(host.querySelector('.task-progress-metric'), value.metric || '');
    text(host.querySelector('.task-progress-detail'), value.detail);
    const bar = host.querySelector('.task-progress-bar');
    if (value.state === 'complete') bar.setAttribute('aria-valuenow', '100');
    else bar.removeAttribute('aria-valuenow');
  };
})();
