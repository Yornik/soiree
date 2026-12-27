/* ==========================================================================
   Soiree Design v2 — Overview Progressive Enhancements
   Owned by wt/v2-overview.
   - Strict CSP: zero setAttribute('style', ...), zero inline <style>, zero onclick.
   - Injects read-only Sponsor share summary into the Money card (modern mode only).
   - Appends quick-done button on Up next rows when editable (modern mode only).
   ========================================================================== */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function api() {
    return window.soiree && window.soiree.v2 ? window.soiree.v2 : null;
  }

  function isModern(v2) {
    return v2.getDesign() === 'modern';
  }

  function isReadOnly(v2) {
    return v2.isEditingLocked() ||
      v2.isArchived() ||
      document.body.classList.contains('is-archived') ||
      document.body.classList.contains('role-viewer');
  }

  function makeCheckIcon() {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    var path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M3.5 8.5 L6.5 11.5 L12.5 4.5');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');

    svg.appendChild(path);
    return svg;
  }

  /* ------------------------------------------------------------------------
     1. Sponsor Share Summary inside #panel-overview .block.money
     ------------------------------------------------------------------------ */
  function syncSponsorMini(v2) {
    var moneyCard = document.querySelector('#panel-overview .block.money');
    if (!moneyCard) return;

    var existing = document.getElementById('v2SponsorMini');
    var sponsors = v2.getSponsors() || [];
    var sponsorsOn = !v2.isSponsorsEnabled || v2.isSponsorsEnabled();
    var shouldHide = !isModern(v2) ||
      !sponsorsOn ||
      sponsors.length === 0 ||
      v2.isArchived() ||
      document.body.classList.contains('is-empty') ||
      document.body.classList.contains('is-archived');

    if (shouldHide) {
      if (existing) existing.remove();
      return;
    }

    var shares = v2.sponsorAmounts() || [];
    var entries = sponsors.map(function (sp, idx) {
      var share = shares[idx] || { amount: 0, pct: 0 };
      return {
        code: v2.sponsorCode(sp),
        rawCode: (sp && sp.code ? String(sp.code) : '').trim(),
        label: v2.sponsorLabel(sp),
        amount: share.amount || 0,
        pct: share.pct || 0,
        unassigned: false,
        order: idx
      };
    });

    entries.sort(function (a, b) {
      return (b.amount - a.amount) || (a.order - b.order);
    });

    if (shares.length > sponsors.length) {
      var loose = shares[sponsors.length];
      if (loose && loose.amount > 0) {
        entries.push({
          code: v2.t('sp.unassigned'),
          rawCode: '',
          label: v2.t('sp.unassigned'),
          amount: loose.amount,
          pct: loose.pct || 0,
          unassigned: true,
          order: sponsors.length
        });
      }
    }

    var host = existing;
    if (!host) {
      host = document.createElement('section');
      host.id = 'v2SponsorMini';
      host.className = 'v2-only v2-sponsor-mini';
      moneyCard.appendChild(host);
    }

    host.setAttribute('aria-label', v2.t('sp.title'));
    host.textContent = '';

    var head = document.createElement('div');
    head.className = 'v2-sponsor-mini-head';

    var title = document.createElement('span');
    title.className = 'v2-sponsor-mini-title';
    title.textContent = v2.t('sp.title');

    var link = document.createElement('button');
    link.type = 'button';
    link.className = 'v2-sponsor-mini-link';
    link.textContent = v2.t('tab.budget');
    link.addEventListener('click', function () {
      v2.openTab('budget');
      v2.setBudgetSearch('');
    });

    head.appendChild(title);
    head.appendChild(link);
    host.appendChild(head);

    var list = document.createElement('ul');
    list.className = 'v2-sponsor-mini-list';

    entries.forEach(function (entry) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'v2-sponsor-mini-row' + (entry.unassigned ? ' is-unassigned' : '');
      btn.title = entry.label;

      var codeEl = document.createElement('span');
      codeEl.className = 'v2-sp-code';
      codeEl.textContent = entry.code;

      var barEl = document.createElement('span');
      barEl.className = 'v2-sp-bar';
      barEl.setAttribute('aria-hidden', 'true');

      var fillEl = document.createElement('span');
      fillEl.className = 'v2-sp-fill' + (entry.unassigned ? ' unassigned' : '');
      fillEl.style.width = Math.max(0, Math.min(100, entry.pct)) + '%';
      barEl.appendChild(fillEl);

      var pctEl = document.createElement('span');
      pctEl.className = 'v2-sp-pct';
      pctEl.textContent = entry.pct + '%';

      var amtEl = document.createElement('span');
      amtEl.className = 'v2-sp-amt';
      amtEl.textContent = v2.fmtCur(entry.amount);

      btn.appendChild(codeEl);
      btn.appendChild(barEl);
      btn.appendChild(pctEl);
      btn.appendChild(amtEl);

      btn.addEventListener('click', function () {
        v2.openTab('budget');
        if (!entry.unassigned && entry.rawCode && entry.amount > 0) {
          v2.setBudgetSearch(entry.rawCode);
        } else {
          v2.setBudgetSearch('');
        }
      });

      li.appendChild(btn);
      list.appendChild(li);
    });

    host.appendChild(list);
  }

  /* ------------------------------------------------------------------------
     2. Quick-Done Button on #upNextList Rows
     ------------------------------------------------------------------------ */
  function syncUpNextActions(v2) {
    var list = document.getElementById('upNextList');
    if (!list) return;

    var canEdit = isModern(v2) && !isReadOnly(v2);
    var labelBase = v2.t('v2.markdone');
    var items = list.querySelectorAll('li');

    Array.prototype.forEach.call(items, function (li, idx) {
      var existing = li.querySelector('.v2-quick-done');
      var taskId = li.dataset ? li.dataset.taskId : li.getAttribute('data-task-id');
      if (!canEdit || !taskId) {
        if (existing) existing.remove();
        return;
      }

      var nameSpan = li.firstElementChild;
      var taskName = nameSpan ? (nameSpan.textContent || '').trim() : '';
      var aria = taskName ? labelBase + ': ' + taskName : labelBase;

      if (existing) {
        existing.title = labelBase;
        existing.setAttribute('aria-label', aria);
        return;
      }

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'v2-only v2-quick-done';
      btn.title = labelBase;
      btn.setAttribute('aria-label', aria);
      btn.appendChild(makeCheckIcon());
      btn.addEventListener('click', function () {
        var hadFocus = document.activeElement === btn;
        if (!v2.setTaskDone(taskId)) return;
        if (hadFocus) {
          var remaining = list.querySelectorAll('.v2-quick-done');
          if (remaining.length) {
            remaining[Math.min(idx, remaining.length - 1)].focus();
          }
        }
      });
      li.appendChild(btn);
    });
  }

  function syncOverview() {
    var v2 = api();
    if (!v2) return;
    syncSponsorMini(v2);
    syncUpNextActions(v2);
  }

  function bodyFlags() {
    var cls = document.body.classList;
    return (cls.contains('is-archived') ? 'A' : '') +
      (cls.contains('is-empty') ? 'E' : '') +
      (cls.contains('role-viewer') ? 'V' : '');
  }

  function init() {
    var v2 = api();
    if (!v2) return;

    syncOverview();

    document.addEventListener('soiree:rendered', syncOverview);
    document.addEventListener('soiree:design', syncOverview);
    document.addEventListener('soiree:tab', function (ev) {
      if (!ev.detail || ev.detail.tab === 'overview') syncOverview();
    });
    v2.onLanguage(syncOverview);

    if (window.MutationObserver && document.body) {
      var lastFlags = bodyFlags();
      new MutationObserver(function () {
        var next = bodyFlags();
        if (next === lastFlags) return;
        lastFlags = next;
        syncOverview();
      }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
