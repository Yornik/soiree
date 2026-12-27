/* ==========================================================================
   Soiree Design v2 — Tasks Progressive Enhancements
   Owned strictly by wt/v2-tasks.
   - Zero inline style= attributes (strict CSP safe).
   - Never injects <tr> nodes or reorders #tasksBody on initial load.
   - Restores pure Classic DOM order & visibility when switched to Classic.
   ========================================================================== */
(function () {
  'use strict';

  var v2 = window.soiree && window.soiree.v2;
  if (!v2) return;

  var panel = document.getElementById('panel-tasks');
  var taskFilters = document.getElementById('taskFilters');
  var tasksBody = document.getElementById('tasksBody');
  if (!panel || !taskFilters || !tasksBody) return;

  var tableWrap = panel.querySelector('.table-wrap');

  // Local trilingual strings for v2-tasks controls not present in app.js.
  var LOCAL = {
    en: {
      urgency: 'Urgency',
      sort: 'Sort',
      view: 'View',
      viewList: 'List',
      viewBoard: 'Board',
      viewAria: 'Task layout',
      boardAria: 'Task Kanban board',
      colNotStarted: 'Not started',
      colInProgress: 'In progress',
      colDone: 'Done',
      addInCol: '+ Add',
      moveLeft: 'Move back',
      moveRight: 'Move forward',
      editTask: 'Edit',
      untitled: 'Untitled task',
      titlePlaceholder: 'Task title',
      save: 'Save',
      cancel: 'Cancel',
      emptyCol: 'No tasks',
      toolbarAria: 'Task view controls',
      ownerAria: 'Filter tasks by owner',
      sortAria: 'Sort tasks',
      noMatch: 'No tasks match the active filters.',
      showing: '{shown} of {total}'
    },
    nl: {
      urgency: 'Urgentie',
      sort: 'Sorteren',
      view: 'Weergave',
      viewList: 'Lijst',
      viewBoard: 'Bord',
      viewAria: 'Taakindeling',
      boardAria: 'Kanban-bord voor taken',
      colNotStarted: 'Niet gestart',
      colInProgress: 'Bezig',
      colDone: 'Klaar',
      addInCol: '+ Toevoegen',
      moveLeft: 'Terugzetten',
      moveRight: 'Verderzetten',
      editTask: 'Bewerken',
      untitled: 'Naamloze taak',
      titlePlaceholder: 'Taaknaam',
      save: 'Opslaan',
      cancel: 'Annuleren',
      emptyCol: 'Geen taken',
      toolbarAria: 'Taakweergave',
      ownerAria: 'Taken filteren op eigenaar',
      sortAria: 'Taken sorteren',
      noMatch: 'Geen taken voldoen aan de actieve filters.',
      showing: '{shown} van {total}'
    },
    id: {
      urgency: 'Prioritas',
      sort: 'Urutkan',
      view: 'Tampilan',
      viewList: 'Daftar',
      viewBoard: 'Papan',
      viewAria: 'Tata letak tugas',
      boardAria: 'Papan Kanban tugas',
      colNotStarted: 'Belum mulai',
      colInProgress: 'Berjalan',
      colDone: 'Selesai',
      addInCol: '+ Tambah',
      moveLeft: 'Pindah mundur',
      moveRight: 'Pindah maju',
      editTask: 'Ubah',
      untitled: 'Tugas tanpa judul',
      titlePlaceholder: 'Judul tugas',
      save: 'Simpan',
      cancel: 'Batal',
      emptyCol: 'Belum ada tugas',
      toolbarAria: 'Kontrol tampilan tugas',
      ownerAria: 'Saring tugas menurut penanggung jawab',
      sortAria: 'Urutkan tugas',
      noMatch: 'Tidak ada tugas yang cocok dengan filter aktif.',
      showing: '{shown} dari {total}'
    }
  };

  function tr(key, vars) {
    var lang = v2.getLang ? v2.getLang() : 'en';
    var dict = LOCAL[lang] || LOCAL.en;
    var s = dict[key] || LOCAL.en[key] || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.replace('{' + k + '}', String(vars[k]));
      });
    }
    return s;
  }

  // View state — defaults leave default table count and order 100% untouched.
  var overdueOnly = false;
  var hideDone = false;
  var VIEW_STORAGE_KEY = 'soiree.taskView';
  function readSavedViewMode() {
    try {
      var saved = window.localStorage && window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === 'board' || saved === 'list') return saved;
    } catch (_) {}
    return 'list';
  }
  function persistViewMode(mode) {
    try {
      if (window.localStorage) window.localStorage.setItem(VIEW_STORAGE_KEY, mode);
    } catch (_) {}
  }

  var sortMode = 'plan'; // 'plan' | 'urgency'
  var viewMode = readSavedViewMode(); // 'list' | 'board'
  var selectedOwner = ''; // normalized lowercase owner key, '' = All
  var domIsReordered = false;
  var lastOwnerSig = '';
  var draggedTaskId = '';
  var editingCardId = '';   // task id currently edited inline on Kanban board
  var addingInCol = '';     // column status currently showing inline add form

  function normalizeOwner(raw) {
    var clean = String(raw || '').trim().replace(/\s+/g, ' ');
    return { raw: clean, key: clean.toLowerCase() };
  }

  function parseISODay(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
  }

  function isOverdue(task, today) {
    return !!(task && task.due && task.status !== 'done' && String(task.due) < today);
  }

  function isMixedCase(str) {
    return str !== str.toUpperCase() && str !== str.toLowerCase();
  }

  function collectOwners(tasks) {
    var map = Object.create(null);
    var keys = [];

    for (var i = 0; i < tasks.length; i++) {
      var norm = normalizeOwner(tasks[i].owner);
      if (!norm.raw) continue;
      var entry = map[norm.key];
      if (!entry) {
        entry = { key: norm.key, count: 0, forms: Object.create(null), formOrder: [] };
        map[norm.key] = entry;
        keys.push(norm.key);
      }
      entry.count += 1;
      if (!entry.forms[norm.raw]) {
        entry.forms[norm.raw] = 0;
        entry.formOrder.push(norm.raw);
      }
      entry.forms[norm.raw] += 1;
    }

    var list = keys.map(function (key) {
      var entry = map[key];
      // Prefer mixed-case spelling when multiple casings exist (e.g. Christian vs CHRISTIAN).
      var best = entry.formOrder[0];
      var bestMixed = isMixedCase(best);
      var bestFreq = entry.forms[best];
      for (var j = 1; j < entry.formOrder.length; j++) {
        var form = entry.formOrder[j];
        var mixed = isMixedCase(form);
        var freq = entry.forms[form];
        if ((mixed && !bestMixed) || (mixed === bestMixed && freq > bestFreq)) {
          best = form;
          bestMixed = mixed;
          bestFreq = freq;
        }
      }
      return { key: key, label: best, count: entry.count };
    });

    list.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
    });
    return list;
  }

  function getActiveStatusFilter() {
    var active = taskFilters.querySelector('.pill.active');
    return active ? (active.getAttribute('data-filter') || 'all') : 'all';
  }

  function buildTaskMap(tasks) {
    var byId = Object.create(null);
    var orderById = Object.create(null);
    for (var i = 0; i < tasks.length; i++) {
      var tk = tasks[i];
      if (tk && tk.id) {
        byId[tk.id] = tk;
        orderById[tk.id] = i;
      }
    }
    return { byId: byId, orderById: orderById };
  }

  function readRowTask(tr, taskMap) {
    var id = tr.dataset.taskId || '';
    if (id && taskMap.byId[id]) return taskMap.byId[id];
    var ownerInput = tr.children[1] && tr.children[1].querySelector('select, input');
    var dueInput = tr.children[2] && tr.children[2].querySelector('input[type="date"]');
    return {
      id: id,
      status: tr.getAttribute('data-status') || 'not-started',
      owner: ownerInput ? ownerInput.value : '',
      due: dueInput ? dueInput.value : ''
    };
  }

  function urgencyBucket(task, today) {
    if (task.status === 'done') return 3;
    if (isOverdue(task, today)) return 0;
    if (task.status === 'in-progress') return 1;
    return 2;
  }

  function compareUrgency(trA, trB, taskMap, today) {
    var a = readRowTask(trA, taskMap);
    var b = readRowTask(trB, taskMap);
    var idxA = a.id && a.id in taskMap.orderById ? taskMap.orderById[a.id] : 0;
    var idxB = b.id && b.id in taskMap.orderById ? taskMap.orderById[b.id] : 0;

    var buckA = urgencyBucket(a, today);
    var buckB = urgencyBucket(b, today);
    if (buckA !== buckB) return buckA - buckB;

    // Done tasks keep their original plan order.
    if (buckA === 3) return idxA - idxB;

    var dueA = a.due ? String(a.due) : '';
    var dueB = b.due ? String(b.due) : '';
    if (dueA && dueB && dueA !== dueB) return dueA < dueB ? -1 : 1;
    if (dueA && !dueB) return -1;
    if (!dueA && dueB) return 1;

    if (buckA === 0) {
      var ipA = a.status === 'in-progress' ? 0 : 1;
      var ipB = b.status === 'in-progress' ? 0 : 1;
      if (ipA !== ipB) return ipA - ipB;
    }
    return idxA - idxB;
  }

  function updateDueHint(tr, task, todayDay) {
    var tdDue = tr.children[2];
    if (!tdDue) return;
    var existing = tdDue.querySelector('.v2-due-hint');

    if (!task || task.status === 'done' || !task.due || todayDay === null) {
      if (existing) existing.remove();
      return;
    }

    var dueDay = parseISODay(task.due);
    if (dueDay === null) {
      if (existing) existing.remove();
      return;
    }

    var diff = dueDay - todayDay;
    var cls;
    var text;
    if (diff < 0) {
      cls = 'v2-only v2-due-hint is-late';
      text = v2.t('v2.dayslate', { n: -diff });
    } else if (diff === 0) {
      cls = 'v2-only v2-due-hint is-today';
      text = v2.t('v2.today');
    } else {
      cls = 'v2-only v2-due-hint ' + (diff <= 7 ? 'is-soon' : 'is-upcoming');
      text = v2.t('v2.indays', { n: diff });
    }

    var el = existing;
    if (!el) {
      el = document.createElement('span');
      tdDue.appendChild(el);
    }
    if (el.className !== cls) el.className = cls;
    if (el.textContent !== text) el.textContent = text;
  }

  // ---------- Build static toolbar DOM once ----------
  var bar = document.createElement('div');
  bar.id = 'v2TaskBar';
  bar.className = 'v2-only v2-task-bar';
  bar.setAttribute('role', 'region');
  bar.hidden = true;

  var mainRow = document.createElement('div');
  mainRow.className = 'v2-task-bar-main';

  // Quick urgency & completion toggles
  var quickGroup = document.createElement('div');
  quickGroup.className = 'v2-task-group v2-quick-group';

  var overdueBtn = document.createElement('button');
  overdueBtn.type = 'button';
  overdueBtn.className = 'v2-chip v2-chip-overdue';
  overdueBtn.setAttribute('data-v2-action', 'overdue');
  overdueBtn.setAttribute('aria-pressed', 'false');
  var overdueDot = document.createElement('span');
  overdueDot.className = 'v2-chip-dot';
  overdueDot.setAttribute('aria-hidden', 'true');
  var overdueLabel = document.createElement('span');
  overdueLabel.className = 'v2-chip-label';
  var overdueCountEl = document.createElement('span');
  overdueCountEl.className = 'v2-chip-count';
  overdueBtn.appendChild(overdueDot);
  overdueBtn.appendChild(overdueLabel);
  overdueBtn.appendChild(overdueCountEl);

  var hideDoneBtn = document.createElement('button');
  hideDoneBtn.type = 'button';
  hideDoneBtn.className = 'v2-chip v2-chip-done';
  hideDoneBtn.setAttribute('data-v2-action', 'hide-done');
  hideDoneBtn.setAttribute('aria-pressed', 'false');
  var hideDoneLabel = document.createElement('span');
  hideDoneLabel.className = 'v2-chip-label';
  var hideDoneCountEl = document.createElement('span');
  hideDoneCountEl.className = 'v2-chip-count';
  hideDoneBtn.appendChild(hideDoneLabel);
  hideDoneBtn.appendChild(hideDoneCountEl);

  quickGroup.appendChild(overdueBtn);
  quickGroup.appendChild(hideDoneBtn);

  // Meta counter + Clear button
  var metaGroup = document.createElement('div');
  metaGroup.className = 'v2-task-meta-group';

  var matchCountEl = document.createElement('span');
  matchCountEl.className = 'v2-task-count';
  matchCountEl.hidden = true;

  var clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'v2-clear-btn';
  clearBtn.hidden = true;

  metaGroup.appendChild(matchCountEl);
  metaGroup.appendChild(clearBtn);

  // Sort toggle (Plan order default vs Urgency)
  var sortGroup = document.createElement('div');
  sortGroup.className = 'v2-task-group v2-sort-group';

  var sortLabelEl = document.createElement('span');
  sortLabelEl.className = 'v2-group-label';

  var sortSeg = document.createElement('div');
  sortSeg.className = 'v2-seg';
  sortSeg.setAttribute('role', 'group');

  var sortPlanBtn = document.createElement('button');
  sortPlanBtn.type = 'button';
  sortPlanBtn.className = 'v2-sort-btn active';
  sortPlanBtn.setAttribute('data-sort', 'plan');
  sortPlanBtn.setAttribute('aria-pressed', 'true');

  var sortUrgencyBtn = document.createElement('button');
  sortUrgencyBtn.type = 'button';
  sortUrgencyBtn.className = 'v2-sort-btn';
  sortUrgencyBtn.setAttribute('data-sort', 'urgency');
  sortUrgencyBtn.setAttribute('aria-pressed', 'false');

  sortSeg.appendChild(sortPlanBtn);
  sortSeg.appendChild(sortUrgencyBtn);
  sortGroup.appendChild(sortLabelEl);
  sortGroup.appendChild(sortSeg);

  // View toggle (List default vs Kanban board)
  var viewGroup = document.createElement('div');
  viewGroup.className = 'v2-task-group v2-view-group';

  var viewLabelEl = document.createElement('span');
  viewLabelEl.className = 'v2-group-label';

  var viewSeg = document.createElement('div');
  viewSeg.className = 'v2-seg';
  viewSeg.setAttribute('role', 'group');

  var viewListBtn = document.createElement('button');
  viewListBtn.type = 'button';
  viewListBtn.className = 'v2-sort-btn active';
  viewListBtn.setAttribute('data-view', 'list');
  viewListBtn.setAttribute('aria-pressed', 'true');

  var viewBoardBtn = document.createElement('button');
  viewBoardBtn.type = 'button';
  viewBoardBtn.className = 'v2-sort-btn';
  viewBoardBtn.setAttribute('data-view', 'board');
  viewBoardBtn.setAttribute('aria-pressed', 'false');

  viewSeg.appendChild(viewListBtn);
  viewSeg.appendChild(viewBoardBtn);
  viewGroup.appendChild(viewLabelEl);
  viewGroup.appendChild(viewSeg);

  mainRow.appendChild(quickGroup);
  mainRow.appendChild(metaGroup);
  mainRow.appendChild(viewGroup);
  mainRow.appendChild(sortGroup);

  // Dynamic Owner chips row
  var ownerRow = document.createElement('div');
  ownerRow.className = 'v2-task-bar-owners';
  ownerRow.hidden = true;

  var ownerLabelEl = document.createElement('span');
  ownerLabelEl.className = 'v2-group-label';

  var ownerChipsEl = document.createElement('div');
  ownerChipsEl.className = 'v2-owner-chips';
  ownerChipsEl.setAttribute('role', 'group');

  ownerRow.appendChild(ownerLabelEl);
  ownerRow.appendChild(ownerChipsEl);

  bar.appendChild(mainRow);
  bar.appendChild(ownerRow);

  // Insert toolbar right after #taskFilters.
  taskFilters.insertAdjacentElement('afterend', bar);

  // Filter-empty notice outside #tasksBody (so #tasksBody row invariants never break).
  var emptyNotice = document.createElement('div');
  emptyNotice.id = 'v2TaskEmpty';
  emptyNotice.className = 'v2-only v2-task-empty';
  emptyNotice.setAttribute('role', 'status');
  emptyNotice.hidden = true;

  var emptyTextEl = document.createElement('span');
  emptyTextEl.className = 'v2-task-empty-text';

  var emptyClearBtn = document.createElement('button');
  emptyClearBtn.type = 'button';
  emptyClearBtn.className = 'ghost-btn v2-task-empty-clear';

  emptyNotice.appendChild(emptyTextEl);
  emptyNotice.appendChild(emptyClearBtn);

  if (tableWrap) {
    tableWrap.appendChild(emptyNotice);
  }

  // Tasks-backed Kanban board container (hidden by default; shown in board view).
  var kanbanWrap = document.createElement('div');
  kanbanWrap.id = 'v2TaskKanban';
  kanbanWrap.className = 'v2-only v2-kanban';
  kanbanWrap.setAttribute('role', 'region');
  kanbanWrap.hidden = true;
  if (tableWrap && tableWrap.parentNode) {
    tableWrap.parentNode.insertBefore(kanbanWrap, tableWrap.nextSibling);
  }

  var KANBAN_COLS = [
    { status: 'not-started', labelKey: 'colNotStarted', prev: null, next: 'in-progress' },
    { status: 'in-progress', labelKey: 'colInProgress', prev: 'not-started', next: 'done' },
    { status: 'done', labelKey: 'colDone', prev: 'in-progress', next: null }
  ];

  function renderKanban(tasks, today, todayDay) {
    var showBoard = v2.getDesign() === 'modern' && viewMode === 'board';
    kanbanWrap.hidden = !showBoard;
    panel.classList.toggle('v2-board-active', showBoard);
    if (!showBoard) return;

    kanbanWrap.setAttribute('aria-label', tr('boardAria'));
    kanbanWrap.textContent = '';

    var locked = v2.isEditingLocked ? v2.isEditingLocked() : false;
    var activeFilter = getActiveStatusFilter();
    var filtered = tasks.filter(function (tk) {
      if (activeFilter !== 'all' && tk.status !== activeFilter) return false;
      if (overdueOnly && !isOverdue(tk, today)) return false;
      if (hideDone && tk.status === 'done') return false;
      if (selectedOwner && normalizeOwner(tk.owner).key !== selectedOwner) return false;
      return true;
    });

    if (sortMode === 'urgency') {
      filtered = filtered.slice().sort(function (a, b) {
        var ba = urgencyBucket(a, today);
        var bb = urgencyBucket(b, today);
        if (ba !== bb) return ba - bb;
        var da = a.due ? String(a.due) : '';
        var db = b.due ? String(b.due) : '';
        if (da && db && da !== db) return da < db ? -1 : 1;
        if (da && !db) return -1;
        if (!da && db) return 1;
        return 0;
      });
    }

    KANBAN_COLS.forEach(function (colDef) {
      var colTasks = filtered.filter(function (tk) { return (tk.status || 'not-started') === colDef.status; });

      var col = document.createElement('section');
      col.className = 'v2-kanban-col';
      col.setAttribute('data-col-status', colDef.status);

      col.addEventListener('dragover', function (ev) {
        if (locked || !draggedTaskId) return;
        ev.preventDefault();
        col.classList.add('is-drag-over');
      });
      col.addEventListener('dragleave', function () {
        col.classList.remove('is-drag-over');
      });
      col.addEventListener('drop', function (ev) {
        ev.preventDefault();
        col.classList.remove('is-drag-over');
        if (locked) return;
        var tid = (ev.dataTransfer && ev.dataTransfer.getData('text/plain')) || draggedTaskId;
        draggedTaskId = '';
        if (tid && v2.setTaskStatus) {
          v2.setTaskStatus(tid, colDef.status);
        }
      });

      var head = document.createElement('header');
      head.className = 'v2-kanban-head';
      var title = document.createElement('h3');
      title.className = 'v2-kanban-title';
      title.textContent = tr(colDef.labelKey);
      var count = document.createElement('span');
      count.className = 'v2-kanban-count';
      count.textContent = String(colTasks.length);
      head.appendChild(title);
      head.appendChild(count);
      col.appendChild(head);

      var list = document.createElement('div');
      list.className = 'v2-kanban-list';

      if (colTasks.length === 0) {
        var empty = document.createElement('p');
        empty.className = 'v2-kanban-empty';
        empty.textContent = tr('emptyCol');
        list.appendChild(empty);
      } else {
        colTasks.forEach(function (tk) {
          var card = document.createElement('article');
          card.className = 'v2-kanban-card';
          if (isOverdue(tk, today)) card.classList.add('is-overdue');
          if (tk.status === 'done') card.classList.add('is-done');
          card.setAttribute('data-task-id', tk.id || '');
          if (!locked && tk.id) {
            card.draggable = true;
            card.addEventListener('dragstart', function (ev) {
              draggedTaskId = tk.id;
              card.classList.add('is-dragging');
              if (ev.dataTransfer) {
                ev.dataTransfer.effectAllowed = 'move';
                ev.dataTransfer.setData('text/plain', tk.id);
              }
            });
            card.addEventListener('dragend', function () {
              draggedTaskId = '';
              card.classList.remove('is-dragging');
            });
          }

          var cardTitle = document.createElement('p');
          cardTitle.className = 'v2-kanban-card-title';
          cardTitle.textContent = (tk.name || '').trim() || tr('untitled');
          card.appendChild(cardTitle);

          if (!locked && editingCardId === tk.id) {
            card.draggable = false;
            card.classList.add('v2-kanban-form');
            card.textContent = '';
            buildKanbanForm(card, tk, function (vals) {
              editingCardId = '';
              if (v2.updateTask) v2.updateTask(tk.id, vals);
            }, function () {
              editingCardId = '';
              sync({ allowReorder: false, allowHideFocused: false });
            });
            list.appendChild(card);
            return;
          }

          var meta = document.createElement('div');
          meta.className = 'v2-kanban-card-meta';
          if ((tk.owner || '').trim()) {
            var ownerBadge = document.createElement('span');
            ownerBadge.className = 'v2-kanban-pill' + (tk.ownerUserId ? ' v2-kanban-pill-account' : '');
            ownerBadge.textContent = tk.owner.trim();
            meta.appendChild(ownerBadge);
          }
          if (tk.due) {
            var dueBadge = document.createElement('span');
            dueBadge.className = 'v2-kanban-pill v2-kanban-due';
            var dueDay = parseISODay(tk.due);
            if (tk.status !== 'done' && dueDay !== null && todayDay !== null && dueDay < todayDay) {
              dueBadge.classList.add('is-late');
            }
            dueBadge.textContent = tk.due;
            meta.appendChild(dueBadge);
          }
          if (meta.childNodes.length) card.appendChild(meta);

          var actions = document.createElement('div');
          actions.className = 'v2-kanban-card-actions';

          if (!locked && colDef.prev) {
            var leftBtn = document.createElement('button');
            leftBtn.type = 'button';
            leftBtn.className = 'v2-kanban-act';
            leftBtn.textContent = '\u2190';
            leftBtn.title = tr('moveLeft');
            leftBtn.setAttribute('aria-label', tr('moveLeft'));
            leftBtn.addEventListener('click', function () {
              if (v2.setTaskStatus) v2.setTaskStatus(tk.id, colDef.prev);
            });
            actions.appendChild(leftBtn);
          }
          if (!locked && colDef.next) {
            var rightBtn = document.createElement('button');
            rightBtn.type = 'button';
            rightBtn.className = 'v2-kanban-act';
            rightBtn.textContent = '\u2192';
            rightBtn.title = tr('moveRight');
            rightBtn.setAttribute('aria-label', tr('moveRight'));
            rightBtn.addEventListener('click', function () {
              if (v2.setTaskStatus) v2.setTaskStatus(tk.id, colDef.next);
            });
            actions.appendChild(rightBtn);
          }
          if (!locked) {
            var editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'v2-kanban-act v2-kanban-edit';
            editBtn.textContent = tr('editTask');
            editBtn.addEventListener('click', function () {
              addingInCol = '';
              editingCardId = tk.id;
              sync({ allowReorder: false, allowHideFocused: false });
              var firstInput = kanbanWrap.querySelector('.v2-kanban-form input[type="text"]');
              if (firstInput) firstInput.focus();
            });
            actions.appendChild(editBtn);
          }

          card.appendChild(actions);
          list.appendChild(card);
        });
      }

      if (!locked && addingInCol === colDef.status) {
        var newCard = document.createElement('form');
        newCard.className = 'v2-kanban-card v2-kanban-form';
        buildKanbanForm(newCard, { name: '', owner: '', ownerUserId: '', due: '', status: colDef.status }, function (vals) {
          addingInCol = '';
          overdueOnly = false;
          selectedOwner = '';
          if (v2.createTask) {
            v2.createTask({
              name: vals.name,
              owner: vals.owner,
              ownerUserId: vals.ownerUserId,
              due: vals.due,
              status: colDef.status
            });
          }
        }, function () {
          addingInCol = '';
          sync({ allowReorder: false, allowHideFocused: false });
        });
        list.appendChild(newCard);
      }

      col.appendChild(list);

      if (!locked && addingInCol !== colDef.status) {
        var addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'v2-kanban-add';
        addBtn.textContent = tr('addInCol');
        addBtn.addEventListener('click', function () {
          editingCardId = '';
          addingInCol = colDef.status;
          sync({ allowReorder: false, allowHideFocused: false });
          var firstInput = kanbanWrap.querySelector('.v2-kanban-form input[type="text"]');
          if (firstInput) firstInput.focus();
        });
        col.appendChild(addBtn);
      }

      kanbanWrap.appendChild(col);
    });
  }

  function buildKanbanForm(container, initial, onSave, onCancel) {
    var people = (v2.getPeople && v2.getPeople()) || [];

    var titleIn = document.createElement('input');
    titleIn.type = 'text';
    titleIn.placeholder = tr('titlePlaceholder');
    titleIn.setAttribute('aria-label', v2.t('k.task'));
    titleIn.value = initial.name || '';
    container.appendChild(titleIn);

    var ownerEl;
    if (people.length > 0) {
      ownerEl = document.createElement('select');
      ownerEl.setAttribute('aria-label', v2.t('k.owner'));
      var optNone = document.createElement('option');
      optNone.value = '';
      optNone.textContent = v2.t('k.unassigned');
      ownerEl.appendChild(optNone);
      var matched = false;
      people.forEach(function (p) {
        var opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.email;
        if (initial.ownerUserId && initial.ownerUserId === p.id) {
          opt.selected = true;
          matched = true;
        }
        ownerEl.appendChild(opt);
      });
      if (!matched && initial.owner) {
        var optLeg = document.createElement('option');
        optLeg.value = '__legacy__';
        optLeg.textContent = v2.t('k.customOwner', { a: initial.owner });
        optLeg.selected = true;
        ownerEl.appendChild(optLeg);
      }
    } else {
      ownerEl = document.createElement('input');
      ownerEl.type = 'text';
      ownerEl.placeholder = v2.t('k.owner');
      ownerEl.setAttribute('aria-label', v2.t('k.owner'));
      ownerEl.value = initial.owner || '';
    }
    container.appendChild(ownerEl);

    var dueIn = document.createElement('input');
    dueIn.type = 'date';
    dueIn.setAttribute('aria-label', v2.t('k.due'));
    dueIn.value = initial.due || '';
    container.appendChild(dueIn);

    var rowBtns = document.createElement('div');
    rowBtns.className = 'v2-kanban-card-actions';

    function submit() {
      var ownerVal = '';
      var ownerUserId = '';
      if (ownerEl.tagName === 'SELECT') {
        var v = ownerEl.value;
        if (v === '__legacy__') {
          ownerVal = initial.owner || '';
          ownerUserId = '';
        } else if (v) {
          for (var i = 0; i < people.length; i++) {
            if (people[i].id === v) {
              ownerUserId = people[i].id;
              ownerVal = people[i].email;
              break;
            }
          }
        }
      } else {
        ownerVal = ownerEl.value.trim();
        ownerUserId = '';
      }
      onSave({
        name: titleIn.value.trim(),
        owner: ownerVal,
        ownerUserId: ownerUserId,
        due: dueIn.value || ''
      });
    }

    var saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'v2-kanban-act v2-kanban-act-primary';
    saveBtn.textContent = tr('save');
    saveBtn.addEventListener('click', submit);

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'v2-kanban-act';
    cancelBtn.textContent = tr('cancel');
    cancelBtn.addEventListener('click', onCancel);

    titleIn.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); onCancel(); }
    });

    rowBtns.appendChild(saveBtn);
    rowBtns.appendChild(cancelBtn);
    container.appendChild(rowBtns);
  }

  // ---------- Classic cleanup ----------
  function restoreClassic() {
    var rows = getTaskRows();
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.remove('v2-task-hidden', 'v2-last-visible');
      var hint = rows[i].querySelector('.v2-due-hint');
      if (hint) hint.remove();
    }
    if (domIsReordered) {
      var state = v2.getState();
      var taskMap = buildTaskMap((state && state.tasks) || []);
      restorePlanOrder(rows, taskMap);
    }
    emptyNotice.hidden = true;
    kanbanWrap.hidden = true;
    panel.classList.remove('v2-board-active');
  }

  function getTaskRows() {
    var out = [];
    var children = tasksBody.children;
    for (var i = 0; i < children.length; i++) {
      var tr = children[i];
      if (tr.tagName === 'TR' && !tr.querySelector('td.empty-cell')) {
        out.push(tr);
      }
    }
    return out;
  }

  function applyRowOrder(sortedRows) {
    var changed = false;
    var current = getTaskRows();
    for (var i = 0; i < sortedRows.length; i++) {
      if (current[i] !== sortedRows[i]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    var frag = document.createDocumentFragment();
    for (var j = 0; j < sortedRows.length; j++) {
      frag.appendChild(sortedRows[j]);
    }
    tasksBody.appendChild(frag);
  }

  function restorePlanOrder(rows, taskMap) {
    var copy = rows.slice().sort(function (trA, trB) {
      var idA = trA.dataset.taskId || '';
      var idB = trB.dataset.taskId || '';
      var idxA = idA in taskMap.orderById ? taskMap.orderById[idA] : 0;
      var idxB = idB in taskMap.orderById ? taskMap.orderById[idB] : 0;
      return idxA - idxB;
    });
    applyRowOrder(copy);
    domIsReordered = false;
  }

  function renderOwnerChips(owners) {
    ownerRow.hidden = owners.length === 0;
    ownerLabelEl.textContent = v2.t('v2.owners');
    ownerChipsEl.setAttribute('aria-label', tr('ownerAria'));

    if (!owners.length) {
      if (lastOwnerSig !== '') {
        ownerChipsEl.textContent = '';
        lastOwnerSig = '';
      }
      return;
    }

    var lang = v2.getLang ? v2.getLang() : 'en';
    var sig = lang + '|' + owners.map(function (o) {
      return o.key + '\t' + o.label + '\t' + o.count;
    }).join('\n');

    if (sig !== lastOwnerSig) {
      var focusedKey = null;
      if (document.activeElement && ownerChipsEl.contains(document.activeElement)) {
        focusedKey = document.activeElement.getAttribute('data-owner');
      }

      ownerChipsEl.textContent = '';

      var allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'v2-chip v2-chip-owner';
      allBtn.setAttribute('data-owner', '');
      var allLbl = document.createElement('span');
      allLbl.className = 'v2-chip-label';
      allLbl.textContent = v2.t('v2.all');
      allBtn.appendChild(allLbl);
      ownerChipsEl.appendChild(allBtn);

      for (var i = 0; i < owners.length; i++) {
        var o = owners[i];
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'v2-chip v2-chip-owner';
        btn.setAttribute('data-owner', o.key);
        btn.title = o.label;

        var lbl = document.createElement('span');
        lbl.className = 'v2-chip-label';
        lbl.textContent = o.label;
        var cnt = document.createElement('span');
        cnt.className = 'v2-chip-count';
        cnt.textContent = String(o.count);

        btn.appendChild(lbl);
        btn.appendChild(cnt);
        ownerChipsEl.appendChild(btn);
      }

      lastOwnerSig = sig;

      if (focusedKey !== null) {
        var buttons = ownerChipsEl.querySelectorAll('.v2-chip-owner');
        var restored = null;
        for (var b = 0; b < buttons.length; b++) {
          if (buttons[b].getAttribute('data-owner') === focusedKey) {
            restored = buttons[b];
            break;
          }
        }
        if (!restored && buttons.length) restored = buttons[0];
        if (restored) restored.focus();
      }
    }

    var allChips = ownerChipsEl.querySelectorAll('.v2-chip-owner');
    for (var k = 0; k < allChips.length; k++) {
      var chip = allChips[k];
      var on = (chip.getAttribute('data-owner') || '') === selectedOwner;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  // ---------- Main sync ----------
  function sync(opts) {
    opts = opts || {};
    var allowReorder = opts.allowReorder !== false;
    var allowHideFocused = opts.allowHideFocused !== false;

    if (v2.getDesign() !== 'modern') {
      restoreClassic();
      return;
    }

    var state = v2.getState();
    var tasks = (state && state.tasks) || [];
    var today = v2.todayISO();
    var todayDay = parseISODay(today);

    bar.setAttribute('aria-label', tr('toolbarAria'));

    bar.hidden = false;
    var hasTasks = tasks.length > 0;
    quickGroup.hidden = !hasTasks;
    sortGroup.hidden = !hasTasks;

    // Update view segmented toggle (List vs Kanban board) even when empty.
    viewLabelEl.textContent = tr('view');
    viewSeg.setAttribute('aria-label', tr('viewAria'));
    viewListBtn.textContent = tr('viewList');
    viewBoardBtn.textContent = tr('viewBoard');
    viewListBtn.classList.toggle('active', viewMode === 'list');
    viewListBtn.setAttribute('aria-pressed', viewMode === 'list' ? 'true' : 'false');
    viewBoardBtn.classList.toggle('active', viewMode === 'board');
    viewBoardBtn.setAttribute('aria-pressed', viewMode === 'board' ? 'true' : 'false');

    if (!hasTasks) {
      metaGroup.hidden = true;
      ownerRow.hidden = true;
      emptyNotice.hidden = true;
      domIsReordered = false;
      var boardEmpty = viewMode === 'board';
      panel.classList.toggle('v2-board-active', boardEmpty);
      kanbanWrap.hidden = !boardEmpty;
      if (boardEmpty) renderKanban(tasks, today, todayDay);
      return;
    }

    metaGroup.hidden = false;

    var overdueCount = 0;
    var doneCount = 0;
    for (var i = 0; i < tasks.length; i++) {
      if (isOverdue(tasks[i], today)) overdueCount += 1;
      if (tasks[i].status === 'done') doneCount += 1;
    }

    var owners = collectOwners(tasks);
    if (selectedOwner) {
      var ownerExists = owners.some(function (o) { return o.key === selectedOwner; });
      if (!ownerExists) selectedOwner = '';
    }

    // Update quick urgency controls
    overdueLabel.textContent = v2.t('v2.overdueonly');
    overdueCountEl.textContent = String(overdueCount);
    overdueBtn.classList.toggle('has-overdue', overdueCount > 0);
    overdueBtn.classList.toggle('active', overdueOnly);
    overdueBtn.setAttribute('aria-pressed', overdueOnly ? 'true' : 'false');

    if (hideDone) {
      hideDoneLabel.textContent = v2.t('v2.showdone', { n: doneCount });
      hideDoneCountEl.textContent = '';
    } else {
      hideDoneLabel.textContent = v2.t('v2.hidedone');
      hideDoneCountEl.textContent = doneCount > 0 ? String(doneCount) : '';
    }
    hideDoneBtn.classList.toggle('active', hideDone);
    hideDoneBtn.setAttribute('aria-pressed', hideDone ? 'true' : 'false');

    // Update sort segmented toggle
    sortLabelEl.textContent = tr('sort');
    sortSeg.setAttribute('aria-label', tr('sortAria'));
    sortPlanBtn.textContent = v2.t('v2.flat');
    sortUrgencyBtn.textContent = tr('urgency');
    sortPlanBtn.classList.toggle('active', sortMode === 'plan');
    sortPlanBtn.setAttribute('aria-pressed', sortMode === 'plan' ? 'true' : 'false');
    sortUrgencyBtn.classList.toggle('active', sortMode === 'urgency');
    sortUrgencyBtn.setAttribute('aria-pressed', sortMode === 'urgency' ? 'true' : 'false');

    // Update dynamic owner chips
    renderOwnerChips(owners);

    // Sync #tasksBody rows
    var rows = getTaskRows();
    var taskMap = buildTaskMap(tasks);

    // 1. Update relative due-date hints on every row
    for (var r = 0; r < rows.length; r++) {
      var tk = readRowTask(rows[r], taskMap);
      updateDueHint(rows[r], tk, todayDay);
    }

    // 2. Apply sort order ONLY when explicitly opted into Urgency (or restoring Plan order)
    if (sortMode === 'urgency' && allowReorder && rows.length > 1) {
      var sorted = rows.slice().sort(function (a, b) {
        return compareUrgency(a, b, taskMap, today);
      });
      applyRowOrder(sorted);
      rows = sorted;
      domIsReordered = true;
    } else if (sortMode === 'plan' && domIsReordered) {
      restorePlanOrder(rows, taskMap);
      rows = getTaskRows();
    }

    // 3. Apply v2 filters cleanly via .v2-task-hidden
    var activeEl = document.activeElement;
    var focusedRow = (!allowHideFocused && activeEl && tasksBody.contains(activeEl) && activeEl.tagName === 'INPUT')
      ? activeEl.closest('tr')
      : null;

    var visibleCount = 0;
    var lastVisibleRow = null;
    for (var v = 0; v < rows.length; v++) {
      var row = rows[v];
      row.classList.remove('v2-last-visible');
      var rowTask = readRowTask(row, taskMap);

      var matches = true;
      if (overdueOnly && !isOverdue(rowTask, today)) matches = false;
      if (matches && hideDone && rowTask.status === 'done') matches = false;
      if (matches && selectedOwner && normalizeOwner(rowTask.owner).key !== selectedOwner) matches = false;

      if (row !== focusedRow) {
        row.classList.toggle('v2-task-hidden', !matches);
      }

      if (!row.classList.contains('v2-task-hidden')) {
        visibleCount += 1;
        lastVisibleRow = row;
      }
    }
    if (lastVisibleRow) {
      lastVisibleRow.classList.add('v2-last-visible');
    }

    // 4. Update filtered count, clear button, and empty-filter notice
    var anyActive = overdueOnly || hideDone || !!selectedOwner || sortMode !== 'plan';
    clearBtn.textContent = v2.t('v2.clear');
    clearBtn.hidden = !anyActive;

    if (rows.length > 0 && visibleCount < rows.length) {
      matchCountEl.textContent = tr('showing', { shown: visibleCount, total: rows.length });
      matchCountEl.hidden = false;
    } else {
      matchCountEl.hidden = true;
    }

    if (rows.length > 0 && visibleCount === 0) {
      emptyTextEl.textContent = tr('noMatch');
      emptyClearBtn.textContent = v2.t('v2.clear');
      emptyNotice.hidden = false;
    } else {
      emptyNotice.hidden = true;
    }

    viewLabelEl.textContent = tr('view');
    viewSeg.setAttribute('aria-label', tr('viewAria'));
    viewListBtn.textContent = tr('viewList');
    viewBoardBtn.textContent = tr('viewBoard');
    viewListBtn.classList.toggle('active', viewMode === 'list');
    viewListBtn.setAttribute('aria-pressed', String(viewMode === 'list'));
    viewBoardBtn.classList.toggle('active', viewMode === 'board');
    viewBoardBtn.setAttribute('aria-pressed', String(viewMode === 'board'));

    renderKanban(tasks, today, todayDay);
  }

  function clearAllV2(moveFocus) {
    overdueOnly = false;
    hideDone = false;
    selectedOwner = '';
    sortMode = 'plan';
    sync({ allowReorder: true, allowHideFocused: true });
    if (moveFocus) {
      var fallback = taskFilters.querySelector('.pill.active') || overdueBtn;
      if (fallback) fallback.focus();
    }
  }

  // ---------- Interactions ----------
  overdueBtn.addEventListener('click', function () {
    overdueOnly = !overdueOnly;
    if (overdueOnly && getActiveStatusFilter() === 'done') {
      v2.setTaskFilter('all');
      return;
    }
    sync({ allowReorder: true, allowHideFocused: true });
  });

  hideDoneBtn.addEventListener('click', function () {
    hideDone = !hideDone;
    if (hideDone && getActiveStatusFilter() === 'done') {
      v2.setTaskFilter('all');
      return;
    }
    sync({ allowReorder: true, allowHideFocused: true });
  });

  sortPlanBtn.addEventListener('click', function () {
    if (sortMode === 'plan') return;
    sortMode = 'plan';
    sync({ allowReorder: true, allowHideFocused: true });
  });

  sortUrgencyBtn.addEventListener('click', function () {
    if (sortMode === 'urgency') return;
    sortMode = 'urgency';
    sync({ allowReorder: true, allowHideFocused: true });
  });

  viewListBtn.addEventListener('click', function () {
    if (viewMode === 'list') return;
    viewMode = 'list';
    editingCardId = '';
    addingInCol = '';
    persistViewMode('list');
    sync({ allowReorder: false, allowHideFocused: false });
  });

  viewBoardBtn.addEventListener('click', function () {
    if (viewMode === 'board') return;
    viewMode = 'board';
    persistViewMode('board');
    sync({ allowReorder: false, allowHideFocused: false });
  });

  ownerChipsEl.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('.v2-chip-owner') : null;
    if (!btn) return;
    var key = btn.getAttribute('data-owner') || '';
    selectedOwner = (key && selectedOwner === key) ? '' : key;
    sync({ allowReorder: true, allowHideFocused: true });
  });

  clearBtn.addEventListener('click', function () {
    clearAllV2(true);
  });

  emptyClearBtn.addEventListener('click', function () {
    clearAllV2(true);
  });

  // Coordinate with native status filter pills so choosing "Done" never conflicts with Hide done / Overdue.
  taskFilters.addEventListener('click', function (ev) {
    var pill = ev.target && ev.target.closest ? ev.target.closest('.pill') : null;
    if (!pill) return;
    if (pill.getAttribute('data-filter') === 'done') {
      hideDone = false;
      overdueOnly = false;
    }
  }, true);

  // Adding a new task should always reveal it even if Overdue or an Owner filter was active.
  var addTaskBtn = document.getElementById('addTaskRow');
  if (addTaskBtn) {
    addTaskBtn.addEventListener('click', function () {
      overdueOnly = false;
      selectedOwner = '';
    }, true);
  }

  // Re-evaluate ordering & filtering after in-place select/date commits or leaving an owner input.
  tasksBody.addEventListener('change', function (ev) {
    var target = ev.target;
    if (!target) return;
    if (target.tagName === 'SELECT' || target.type === 'date') {
      sync({ allowReorder: true, allowHideFocused: true });
    }
  });

  tasksBody.addEventListener('focusout', function (ev) {
    var target = ev.target;
    if (target && target.tagName === 'INPUT' && target.type === 'text') {
      sync({ allowReorder: true, allowHideFocused: true });
    }
  });

  // ---------- Bridge lifecycle hooks ----------
  document.addEventListener('soiree:rendered', function (ev) {
    var section = ev && ev.detail && ev.detail.section;
    if (section === 'tasks') {
      domIsReordered = false;
      sync({ allowReorder: true, allowHideFocused: true });
    } else if (section === 'overview') {
      // Inline task edits (owner, due, status) trigger renderOverview() without rebuilding #tasksBody.
      sync({ allowReorder: false, allowHideFocused: false });
    }
  });

  document.addEventListener('soiree:design', function () {
    sync({ allowReorder: true, allowHideFocused: true });
  });

  document.addEventListener('soiree:tab', function (ev) {
    if (ev && ev.detail && ev.detail.tab === 'tasks') {
      sync({ allowReorder: false, allowHideFocused: false });
    }
  });

  v2.onLanguage(function () {
    lastOwnerSig = '';
    sync({ allowReorder: true, allowHideFocused: true });
  });

  // Initial sync: app.js runs renderAll() synchronously before this deferred script executes.
  sync({ allowReorder: false, allowHideFocused: false });
})();
