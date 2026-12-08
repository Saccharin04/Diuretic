'use strict';

const { nodes, edges, questions, sources } = window.ATLAS;
const $ = selector => document.querySelector(selector);
const nodeById = new Map(nodes.map(node => [node.id, node]));
const questionById = new Map(questions.map(question => [question.id, question]));
const sourceById = new Map(sources.map(source => [source[0], source]));
const storageKey = 'diuretic-ras-atlas-v1';
const categories = ['肾单位基础', '利尿药', 'RAS药物', '临床整合'];
const columns = categories.map(category => nodes.filter(node => node.group === category));
const positions = new Map();
columns.forEach((column, columnIndex) => {
  column.forEach((node, rowIndex) => {
    positions.set(node.id, { x: 24 + columnIndex * 310, y: 60 + rowIndex * 86 });
  });
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

let saved = {};
try {
  const value = JSON.parse(localStorage.getItem(storageKey) || '{}');
  if (value && typeof value === 'object' && !Array.isArray(value)) saved = value;
} catch {
  // The notebook remains available when browser storage is unavailable.
}

const reviewed = new Set((Array.isArray(saved.reviewed) ? saved.reviewed : [])
  .filter(id => questionById.has(id)));
const marks = new Set((Array.isArray(saved.marks) ? saved.marks : [])
  .filter(id => questionById.has(id)));
const state = {
  selected: 'K01', group: '全部', query: '', level: 0, reviewOnly: false, zoom: 1
};
let printing = false;
let expandedBeforePrint = [];
let detailWasOpen = [];

$('#notes').value = typeof saved.notes === 'string' ? saved.notes : '';
$('#teaching').value = typeof saved.teaching === 'string' ? saved.teaching : '';
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
document.body.classList.toggle('dark', typeof saved.dark === 'boolean' ? saved.dark : prefersDark);

function showToast(message) {
  $('#toast').textContent = message;
  $('#toast').style.display = 'block';
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { $('#toast').style.display = 'none'; }, 2300);
}

function saveNotebook() {
  const value = {
    notes: $('#notes').value,
    teaching: $('#teaching').value,
    reviewed: [...reviewed],
    marks: [...marks],
    dark: document.body.classList.contains('dark')
  };
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
    $('#save-status').textContent = '已自动保存 · 仅保存在当前浏览器';
  } catch {
    $('#save-status').textContent = '浏览器存储不可用，请及时导出手记';
  }
  $('#progress').textContent = `已展开 ${reviewed.size} / ${questions.length} 道讨论要点 · ${marks.size} 道待复习`;
}

$('#theme').addEventListener('click', () => {
  document.body.classList.toggle('dark');
  saveNotebook();
});
$('#notes').addEventListener('input', saveNotebook);
$('#teaching').addEventListener('input', saveNotebook);

function renderGroupButtons() {
  $('#groups').innerHTML = ['全部', ...categories].map(group => `
    <button data-group="${group}" class="${state.group === group ? 'active' : ''}"
      aria-pressed="${state.group === group}">${group}</button>`).join('');
}

$('#groups').addEventListener('click', event => {
  const button = event.target.closest('[data-group]');
  if (!button) return;
  state.group = button.dataset.group;
  renderGroupButtons();
  renderKnowledgeGraph();
});
$('#search').addEventListener('input', event => {
  state.query = event.target.value.trim().toLowerCase();
  renderKnowledgeGraph();
});

function renderKnowledgeGraph(options = state) {
  const matched = nodes.filter(node => {
    const searchable = [node.id, node.title, node.sub, node.mechanism, node.morph, node.clinic]
      .join(' ').toLowerCase();
    return (options.group === '全部' || node.group === options.group)
      && (!options.query || searchable.includes(options.query));
  });
  const matchingIds = new Set(matched.map(node => node.id));
  const visibleIds = new Set(matchingIds);
  if (options.group !== '全部' || options.query) {
    edges.forEach(edge => {
      if (matchingIds.has(edge.source) || matchingIds.has(edge.target)) {
        visibleIds.add(edge.source);
        visibleIds.add(edge.target);
      }
    });
  }
  const neighborCount = visibleIds.size - matchingIds.size;
  $('#map-status').textContent = `${matched.length} 个匹配节点${neighborCount ? ` · ${neighborCount} 个相邻节点` : ''}`;
  if (!matched.length) {
    $('#graph').innerHTML = '<div class="empty">未找到匹配内容。试试“NKCC2”“高钾”或“ACEI”。</div>';
    $('#detail').innerHTML = '<p>调整搜索或分类后，选择知识节点查看详情。</p>';
    return;
  }
  if (!visibleIds.has(state.selected)) state.selected = matched[0].id;
  const width = 1260;
  const height = 60 + Math.max(...columns.map(column => column.length)) * 86;
  let svg = `<svg class="graph-svg" xmlns="http://www.w3.org/2000/svg"
    width="${width * options.zoom}" height="${height * options.zoom}"
    viewBox="0 0 ${width} ${height}" role="group" aria-label="可交互知识图谱">
    <defs><marker id="knowledge-arrow" viewBox="0 0 10 10" refX="9" refY="5"
      markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0 0L10 5L0 10Z" fill="var(--muted)"/></marker></defs>`;
  categories.forEach((category, index) => {
    svg += `<text class="column-label" x="${24 + index * 310}" y="28">${category}</text>`;
  });
  const visibleEdges = edges.filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target));
  const isFocused = edge => edge.source === state.selected || edge.target === state.selected;
  visibleEdges.sort((first, second) => Number(isFocused(first)) - Number(isFocused(second)));
  visibleEdges.forEach(edge => {
    const from = positions.get(edge.source);
    const to = positions.get(edge.target);
    const focused = isFocused(edge);
    let path, labelX, labelY;
    if (from.x === to.x) {
      const right = from.x + 270;
      path = `M${right} ${from.y + 29} C${right + 30} ${from.y + 29},${right + 30} ${to.y + 29},${right} ${to.y + 29}`;
      labelX = right + 8;
      labelY = (from.y + to.y) / 2 + 29;
    } else {
      const forward = to.x > from.x;
      const fromX = from.x + (forward ? 270 : 0);
      const toX = to.x + (forward ? 0 : 270);
      const middleX = (fromX + toX) / 2;
      path = `M${fromX} ${from.y + 29} C${middleX} ${from.y + 29},${middleX} ${to.y + 29},${toX} ${to.y + 29}`;
      labelX = middleX;
      labelY = (from.y + to.y) / 2 + 23;
    }
    const description = `${nodeById.get(edge.source).title} → ${edge.label} → ${nodeById.get(edge.target).title}`;
    svg += `<path class="edge ${focused ? 'focus' : ''}" d="${path}"
      marker-end="url(#knowledge-arrow)" opacity="${focused ? 1 : 0.25}">
      <title>${escapeHtml(description)}</title></path>`;
    if (focused) {
      svg += `<text class="edge-label focus" text-anchor="middle" x="${labelX}" y="${labelY}">${escapeHtml(edge.label)}</text>`;
    }
  });
  nodes.filter(node => visibleIds.has(node.id)).forEach(node => {
    const position = positions.get(node.id);
    svg += `<g class="node ${state.selected === node.id ? 'selected' : ''}"
      transform="translate(${position.x},${position.y})" tabindex="0" role="button"
      data-node="${node.id}" aria-label="${node.id} ${escapeHtml(node.title)}"
      aria-pressed="${state.selected === node.id}" opacity="${matchingIds.has(node.id) ? 1 : 0.55}">
      <rect width="270" height="58" rx="10"/>
      <text class="node-id" x="12" y="20">${node.id}</text>
      <text class="node-question" x="254" y="20" text-anchor="end">问 ${questions.filter(question => question.nodes.includes(node.id)).length}</text>
      <text class="node-title" x="12" y="43">${escapeHtml(node.title)}</text></g>`;
  });
  $('#graph').innerHTML = svg + '</svg>';
  $('#zoomreset').textContent = `${Math.round(options.zoom * 100)}%`;
  renderNodeDetail();
}

function renderNodeDetail() {
  const node = nodeById.get(state.selected);
  const related = questions.filter(question => question.nodes.includes(node.id));
  const connections = edges.filter(edge => edge.source === node.id || edge.target === node.id);
  $('#detail').innerHTML = `
    <div class="detail-id">${node.id} / ${node.group}</div>
    <h3>${escapeHtml(node.title)}</h3><div class="detail-sub">${escapeHtml(node.sub)}</div>
    <h4>概念与机制</h4><p>${escapeHtml(node.mechanism)}</p>
    <h4>识别与线索</h4><p>${escapeHtml(node.morph)}</p>
    <h4>表现与联系</h4><p>${escapeHtml(node.clinic)}</p>
    <div class="caution"><b>辨析提醒</b><br>${escapeHtml(node.pitfall)}</div>
    <h4>节点关系 · ${connections.length}</h4><div class="chips">${connections.map(edge => {
      const outgoing = edge.source === node.id;
      const otherId = outgoing ? edge.target : edge.source;
      return `<button class="chip" data-goto="${otherId}">${outgoing ? '后续' : '前序'} · ${escapeHtml(edge.label)} · ${escapeHtml(nodeById.get(otherId).title)}</button>`;
    }).join('')}</div>
    <h4>关联问题 · ${related.length}</h4><div class="chips">${related.map(question =>
      `<button class="chip" data-question="${question.id}">${question.id} · ${escapeHtml(question.title)}</button>`).join('')}</div>
    <h4>知识来源</h4>${node.sources.map(id => {
      const source = sourceById.get(id);
      return `<a href="${escapeHtml(source[2])}" target="_blank" rel="noopener">${escapeHtml(source[1])}</a>`;
    }).join('')}`;
}

function selectNode(id, scroll = false) {
  state.selected = id;
  if (scroll) {
    state.group = '全部';
    state.query = '';
    $('#search').value = '';
    renderGroupButtons();
  }
  renderKnowledgeGraph();
  if (scroll) {
    $('#knowledge').scrollIntoView({ behavior: 'smooth' });
    const position = positions.get(id);
    $('#map-scroll').scrollTo({
      top: Math.max(0, position.y * state.zoom - 150),
      left: Math.max(0, position.x * state.zoom - 100),
      behavior: 'smooth'
    });
  }
}

$('#graph').addEventListener('click', event => {
  const node = event.target.closest('[data-node]');
  if (node) selectNode(node.dataset.node);
});
$('#graph').addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-node]')) {
    event.preventDefault();
    selectNode(event.target.dataset.node);
  }
});
$('#detail').addEventListener('click', event => {
  const node = event.target.closest('[data-goto]');
  const question = event.target.closest('[data-question]');
  if (node) selectNode(node.dataset.goto, true);
  if (question) gotoQuestion(question.dataset.question);
});
$('#zoomin').addEventListener('click', () => {
  state.zoom = Math.min(1.6, state.zoom + 0.15);
  renderKnowledgeGraph();
});
$('#zoomout').addEventListener('click', () => {
  state.zoom = Math.max(0.55, state.zoom - 0.15);
  renderKnowledgeGraph();
});
$('#zoomreset').addEventListener('click', () => {
  state.zoom = 1;
  renderKnowledgeGraph();
});

function updateQuestionFilters() {
  document.querySelectorAll('[data-level]').forEach(button => {
    const active = Number(button.dataset.level) === state.level;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  });
  $('#review-mode').setAttribute('aria-pressed', state.reviewOnly);
}

function renderQuestions(options = state, expanded = []) {
  const visible = questions.filter(question =>
    (options.level === 0 || question.level === options.level)
    && (!options.reviewOnly || marks.has(question.id)));
  $('#qcount').textContent = `显示 ${visible.length} / ${questions.length} 道 · 每题均有知识溯源`;
  $('#question-list').innerHTML = visible.map(question => `
    <article class="question-card" id="${question.id}">
      <div class="qmeta"><span>${question.id} / ${question.kind}</span>
        <span class="level">${['', 'Ⅰ 记忆', 'Ⅱ 分析', 'Ⅲ 应用'][question.level]}</span></div>
      <h3>${escapeHtml(question.title)}</h3><p>${escapeHtml(question.body)}</p>
      <div class="chips">${question.nodes.map(id =>
        `<button class="chip" data-goto="${id}" title="返回知识节点">${id} ${escapeHtml(nodeById.get(id).title)}</button>`).join('')}</div>
      <details data-answer="${question.id}" ${printing || expanded.includes(question.id) ? 'open' : ''}>
        <summary>先独立思考，再展开讨论要点</summary><p>${escapeHtml(question.answer)}</p></details>
      <div class="qbottom">${question.pre
        ? `<button class="prereq" data-pre="${question.pre}">前置问题 ${question.pre}</button>` : '<span></span>'}
        <button data-mark="${question.id}" class="${marks.has(question.id) ? 'marked' : ''}"
          aria-pressed="${marks.has(question.id)}">${marks.has(question.id) ? '已加入待复习' : '加入待复习'}</button>
      </div></article>`).join('') || '<div class="empty">这里还没有待复习问题。可在问题卡片中添加。</div>';
  if (printing) return;
  document.querySelectorAll('[data-answer]').forEach(details => {
    details.addEventListener('toggle', () => {
      if (details.open && !printing && details.isConnected) {
        reviewed.add(details.dataset.answer);
        saveNotebook();
      }
    });
  });
}

function gotoQuestion(id) {
  state.level = 0;
  state.reviewOnly = false;
  updateQuestionFilters();
  renderQuestions();
  const card = document.getElementById(id);
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.setAttribute('tabindex', '-1');
  card.focus({ preventScroll: true });
}

$('#levels').addEventListener('click', event => {
  const button = event.target.closest('[data-level]');
  if (!button) return;
  state.level = Number(button.dataset.level);
  updateQuestionFilters();
  renderQuestions();
});
$('#review-mode').addEventListener('click', () => {
  state.reviewOnly = !state.reviewOnly;
  updateQuestionFilters();
  renderQuestions();
});
$('#question-list').addEventListener('click', event => {
  const node = event.target.closest('[data-goto]');
  const previous = event.target.closest('[data-pre]');
  const mark = event.target.closest('[data-mark]');
  if (node) selectNode(node.dataset.goto, true);
  if (previous) gotoQuestion(previous.dataset.pre);
  if (mark) {
    const id = mark.dataset.mark;
    if (marks.has(id)) marks.delete(id);
    else marks.add(id);
    saveNotebook();
    if (state.reviewOnly) renderQuestions();
    else {
      mark.classList.toggle('marked', marks.has(id));
      mark.setAttribute('aria-pressed', marks.has(id));
      mark.textContent = marks.has(id) ? '已加入待复习' : '加入待复习';
    }
  }
});

function renderQuestionNetwork() {
  const questionPositions = new Map();
  const counts = [1, 2, 3].map(level => questions.filter(question => question.level === level).length);
  [1, 2, 3].forEach((level, columnIndex) => {
    questions.filter(question => question.level === level).forEach((question, index) => {
      questionPositions.set(question.id, { x: 20 + columnIndex * 370, y: 56 + index * 80 });
    });
  });
  const relations = questions.filter(question => question.pre)
    .map(question => ({ from: question.pre, to: question.id, label: '前置进阶', similar: false }));
  relations.push(
    { from: 'Q07', to: 'Q08', label: '对照 · 钙处理', similar: true },
    { from: 'Q13', to: 'Q14', label: '对照 · 肾血流与醛固酮', similar: true },
    { from: 'Q23', to: 'Q24', label: '对照 · 低钾与高钾', similar: true }
  );
  const height = 70 + Math.max(...counts) * 80;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1130" height="${height}"
    viewBox="0 0 1130 ${height}" role="group" aria-label="问题关系图">
    <defs><marker id="question-arrow" viewBox="0 0 10 10" refX="9" refY="5"
      markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--blue)"/></marker></defs>`;
  ['Ⅰ 记忆 / 概念', 'Ⅱ 分析 / 机制', 'Ⅲ 应用 / 病例与综合'].forEach((title, index) => {
    svg += `<text class="qnet-heading" x="${20 + index * 370}" y="26">${title}</text>`;
  });
  relations.forEach(relation => {
    const from = questionPositions.get(relation.from);
    const to = questionPositions.get(relation.to);
    const sameColumn = from.x === to.x;
    const path = sameColumn
      ? `M${from.x + 300} ${from.y + 27} C${from.x + 340} ${from.y + 27},${to.x + 340} ${to.y + 27},${to.x + 300} ${to.y + 27}`
      : `M${from.x + 300} ${from.y + 27} C${from.x + 335} ${from.y + 27},${to.x - 35} ${to.y + 27},${to.x} ${to.y + 27}`;
    svg += `<path class="qnet-edge ${relation.similar ? 'similar' : ''}" d="${path}"
      ${relation.similar ? '' : 'marker-end="url(#question-arrow)"'}>
      <title>${relation.from} ${relation.label} ${relation.to}</title></path>`;
  });
  questions.forEach(question => {
    const position = questionPositions.get(question.id);
    const title = question.title.replace(/^病例[A-Z] · /, '');
    const abbreviated = title.length > 20 ? title.slice(0, 19) + '…' : title;
    svg += `<g role="button" tabindex="0" data-qnet="${question.id}"
      aria-label="跳转${question.id} ${escapeHtml(question.title)}" transform="translate(${position.x},${position.y})">
      <rect width="300" height="54" rx="9"/>
      <text x="12" y="20" class="qnet-id">${question.id}${question.pre ? ` · 前置 ${question.pre}` : ''}</text>
      <text x="12" y="42" class="qnet-title">${escapeHtml(abbreviated)}</text></g>`;
  });
  $('#question-network').innerHTML = svg + '</svg><p class="note-line">实线和箭头表示前置到进阶，同层通常从上到下。虚线表示对照关系；每题下方均列出知识节点。</p>';
}

$('#question-network').addEventListener('click', event => {
  const question = event.target.closest('[data-qnet]');
  if (question) gotoQuestion(question.dataset.qnet);
});
$('#question-network').addEventListener('keydown', event => {
  const question = event.target.closest('[data-qnet]');
  if (question && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    gotoQuestion(question.dataset.qnet);
  }
});

$('#sources').innerHTML = sources.map(source => `<div class="source-item">
  <a href="${escapeHtml(source[2])}" target="_blank" rel="noopener">${escapeHtml(source[1])}</a>
  <p>${escapeHtml(source[3])}</p></div>`).join('');

$('#export').addEventListener('click', () => {
  saveNotebook();
  const reviewList = [...marks].map(id => {
    const question = questionById.get(id);
    return `- ${id} ${question.title}（${question.nodes.join('、')}）`;
  }).join('\n');
  const text = `# 利尿药与RAS降压药 · 我的学习记录\n\n导出时间 ${new Date().toLocaleString('zh-CN')}\n\n## 问题与反思\n${$('#notes').value || '尚未填写'}\n\n## 课堂使用 / 讲评记录\n${$('#teaching').value || '尚未记录真实课堂使用'}\n\n## 待复习问题\n${reviewList || '无'}\n\n## 已展开讨论要点\n${[...reviewed].join('、') || '无'}\n\n展开讨论要点不等于已掌握。本记录来自当前浏览器。\n`;
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Diuretic-利尿药与RAS-学习手记.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('学习手记已导出');
});

function preparePrint() {
  if (printing) return;
  printing = true;
  expandedBeforePrint = [...document.querySelectorAll('[data-answer][open]')]
    .map(details => details.dataset.answer);
  detailWasOpen = [...document.querySelectorAll('details:not([data-answer])')]
    .map(details => ({ details, open: details.open }));
  renderKnowledgeGraph({ group: '全部', query: '', zoom: 1 });
  renderQuestions({ level: 0, reviewOnly: false });
  detailWasOpen.forEach(record => { record.details.open = true; });
  $('#print-content').innerHTML = '<h2>知识节点与来源</h2>' + nodes.map(node => `
    <article><h3>${node.id} ${escapeHtml(node.title)}</h3><p>${escapeHtml(node.mechanism)}</p>
      <p>${escapeHtml(node.morph)}</p><p>${escapeHtml(node.clinic)}</p>
      <p>辨析提醒　${escapeHtml(node.pitfall)}</p>
      <p>来源　${node.sources.map(id => {
        const source = sourceById.get(id);
        return `${escapeHtml(source[1])} ${escapeHtml(source[2])}`;
      }).join('；')}</p></article>`).join('')
    + '<h2>知识关系索引</h2>' + edges.map(edge => `<p>${edge.source} ${escapeHtml(nodeById.get(edge.source).title)} → ${escapeHtml(edge.label)} → ${edge.target} ${escapeHtml(nodeById.get(edge.target).title)}</p>`).join('');
}

$('#print').addEventListener('click', () => window.print());
window.addEventListener('beforeprint', preparePrint);
window.addEventListener('afterprint', () => {
  if (!printing) return;
  detailWasOpen.forEach(record => { record.details.open = record.open; });
  printing = false;
  renderKnowledgeGraph();
  renderQuestions(state, expandedBeforePrint);
});

renderGroupButtons();
renderKnowledgeGraph();
updateQuestionFilters();
renderQuestions();
renderQuestionNetwork();
saveNotebook();
