/* Soiree Design v2 — Budget progressive enhancements (owned by wt/v2-budget).
 * Zero inline styles, zero localStorage writes, zero mutation of app.js state
 * or raw input values. All injected elements carry .v2-only so Classic & Print
 * render 1:1 untouched.
 */
(function () {
  'use strict';

  var v2 = window.soiree && window.soiree.v2;
  if (!v2) return;

  var panel = document.getElementById('panel-budget');
  var ceilingInput = document.getElementById('ceilingInput');
  var inflationInput = document.getElementById('inflationInput');
  var rateInput = document.getElementById('rateInput');
  var rateField = document.getElementById('rateField');
  var sponsorGrid = document.getElementById('sponsorGrid');
  var budgetBody = document.getElementById('budgetBody');
  var budgetSearch = document.getElementById('budgetSearch');
  var splitList = document.getElementById('splitList');
  var splitEvenly = document.getElementById('splitEvenly');
  var addBudgetRow = document.getElementById('addBudgetRow');
  if (!panel || !budgetBody) return;

  var CONFIG = (function () {
    try {
      var el = document.getElementById('soiree-config');
      return el ? JSON.parse(el.textContent || '{}') : {};
    } catch (e) {
      return {};
    }
  })();

  var LOC = CONFIG.locale || 'en-US';
  var CUR = CONFIG.currency || 'EUR';
  var SECONDARY = (CONFIG.secondaryCurrency || '').trim();

  var fmtRatePrecise = (function () {
    try {
      return new Intl.NumberFormat(LOC, {
        style: 'currency',
        currency: CUR,
        minimumFractionDigits: 0,
        maximumFractionDigits: 4
      });
    } catch (e) {
      return null;
    }
  })();

  function fmtRatePrimary(rate) {
    if (!Number.isFinite(rate) || rate <= 0) return '';
    if (rate >= 10 && Math.abs(rate - Math.round(rate)) < 1e-6) {
      return v2.fmtCur(rate);
    }
    if (fmtRatePrecise) return fmtRatePrecise.format(rate);
    return CUR + ' ' + rate;
  }

  function isModern() {
    return v2.getDesign() === 'modern';
  }

  /* ----------------------------------------------------------------------
     Filter state (view-only, reset when leaving modern or adding a line)
     ---------------------------------------------------------------------- */
  var statusFilter = 'all';   // 'all' | 'unpaid' | 'partial' | 'paid'
  var sponsorFilter = 'all';  // 'all' | sponsor.id | '__unassigned__' | '__combo__:id1,id2'

  function isFilterActive() {
    return statusFilter !== 'all' || sponsorFilter !== 'all';
  }

  /* ----------------------------------------------------------------------
     1. Formatted currency previews under settings inputs
     ---------------------------------------------------------------------- */
  function createPreview(input, id, muted) {
    if (!input || !input.parentNode) return null;
    var span = document.createElement('span');
    span.id = id;
    span.className = 'v2-only v2-field-preview' + (muted ? ' v2-preview-muted' : '');
    span.setAttribute('aria-live', 'polite');
    span.hidden = true;
    input.parentNode.appendChild(span);
    return span;
  }

  var ceilingPreview = createPreview(ceilingInput, 'v2CeilingPreview', false);
  var inflationPreview = createPreview(inflationInput, 'v2InflationPreview', true);
  var ratePreview = createPreview(rateInput, 'v2RatePreview', true);

  function updatePreviews() {
    if (!isModern()) return;
    var st = v2.getState();
    var m = v2.getTotals();

    if (ceilingPreview && ceilingInput) {
      var badCeiling = ceilingInput.getAttribute('aria-invalid') === 'true';
      var ceiling = Number(st.ceiling) || 0;
      if (!badCeiling && ceiling > 0) {
        var text = v2.fmtCur(ceiling);
        var sec = v2.fmtSecondary(ceiling);
        if (sec && sec !== '–') text += ' · ' + sec;
        ceilingPreview.textContent = text;
        ceilingPreview.hidden = false;
      } else {
        ceilingPreview.textContent = '';
        ceilingPreview.hidden = true;
      }
    }

    if (inflationPreview && inflationInput) {
      var badInf = inflationInput.getAttribute('aria-invalid') === 'true';
      var pct = Number(st.inflationPct) || 0;
      var delta = Math.round(m.forecast - m.total);
      if (!badInf && pct > 0 && delta > 0) {
        inflationPreview.textContent = '+' + v2.fmtCur(delta);
        inflationPreview.hidden = false;
      } else {
        inflationPreview.textContent = '';
        inflationPreview.hidden = true;
      }
    }

    if (ratePreview && rateInput) {
      var badRate = rateInput.getAttribute('aria-invalid') === 'true';
      var rate = Number(st.fxRate) || 0;
      var hasSecondary = !!SECONDARY && (!rateField || rateField.style.display !== 'none');
      if (hasSecondary && !badRate && rate > 0) {
        var oneSec = v2.fmtSecondary(rate);
        var eqPrimary = fmtRatePrimary(rate);
        if (oneSec && oneSec !== '–' && eqPrimary) {
          ratePreview.textContent = oneSec + ' = ' + eqPrimary;
          ratePreview.hidden = false;
        } else {
          ratePreview.textContent = '';
          ratePreview.hidden = true;
        }
      } else {
        ratePreview.textContent = '';
        ratePreview.hidden = true;
      }
    }
  }

  /* ----------------------------------------------------------------------
     2. Summary strip Paid readout (.v2-only.v2-summary-paid)
     Appended as LAST child of .reckoning.compact so mobile :nth-child(-n+2)
     keeps hiding #sumTotalAlt and #sumOwingAlt untouched.
     ---------------------------------------------------------------------- */
  var summaryPaid = null;
  var summaryPaidLabel = null;
  var summaryPaidNum = null;
  var summaryPaidPct = null;

  (function buildSummaryPaid() {
    var strip = panel.querySelector('.reckoning.compact');
    if (!strip) return;
    summaryPaid = document.createElement('div');
    summaryPaid.id = 'v2SummaryPaid';
    summaryPaid.className = 'fig v2-only v2-summary-paid';

    summaryPaidLabel = document.createElement('span');
    summaryPaidLabel.className = 'fig-label';

    summaryPaidNum = document.createElement('span');
    summaryPaidNum.id = 'v2SummaryPaidNum';
    summaryPaidNum.className = 'fig-num paid';
    summaryPaidNum.textContent = '–';

    summaryPaidPct = document.createElement('span');
    summaryPaidPct.id = 'v2SummaryPaidPct';
    summaryPaidPct.className = 'fig-sub';

    summaryPaid.appendChild(summaryPaidLabel);
    summaryPaid.appendChild(summaryPaidNum);
    summaryPaid.appendChild(summaryPaidPct);
    strip.appendChild(summaryPaid);
  })();

  function updateSummaryPaid() {
    if (!summaryPaid) return;
    var m = v2.getTotals();
    summaryPaidLabel.textContent = v2.t('f.paid');
    summaryPaidNum.textContent = v2.fmtCur(m.paid);
    if (m.total > 0) {
      var pct = Math.round((m.settled / m.total) * 100);
      summaryPaidPct.textContent = pct + '%';
    } else {
      summaryPaidPct.textContent = '';
    }
  }

  /* ----------------------------------------------------------------------
     3. Interactive Filter Bar (.v2-only.v2-budget-bar)
     ---------------------------------------------------------------------- */
  var filterBar = document.createElement('div');
  filterBar.id = 'v2BudgetBar';
  filterBar.className = 'v2-only v2-budget-bar';

  var statusGroup = document.createElement('div');
  statusGroup.className = 'v2-filter-group';
  statusGroup.setAttribute('role', 'group');

  var statusLabel = document.createElement('span');
  statusLabel.className = 'v2-filter-label';
  var statusChipsWrap = document.createElement('div');
  statusChipsWrap.className = 'v2-chip-row';
  statusGroup.appendChild(statusLabel);
  statusGroup.appendChild(statusChipsWrap);

  var STATUS_MODES = [
    { key: 'all', i18n: 'v2.all' },
    { key: 'unpaid', i18n: 'v2.unpaid' },
    { key: 'partial', i18n: 'v2.partial' },
    { key: 'paid', i18n: 'v2.paid' }
  ];

  var statusButtons = {};
  STATUS_MODES.forEach(function (mode) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'v2-chip';
    btn.setAttribute('data-status', mode.key);
    btn.setAttribute('aria-pressed', mode.key === 'all' ? 'true' : 'false');

    var txt = document.createElement('span');
    txt.className = 'v2-chip-text';
    var cnt = document.createElement('span');
    cnt.className = 'v2-chip-count';

    btn.appendChild(txt);
    btn.appendChild(cnt);
    btn.addEventListener('click', function () {
      statusFilter = (statusFilter === mode.key && mode.key !== 'all') ? 'all' : mode.key;
      applyFiltersAndSync(true);
    });
    statusChipsWrap.appendChild(btn);
    statusButtons[mode.key] = { btn: btn, txt: txt, cnt: cnt, i18n: mode.i18n };
  });

  var filterSep = document.createElement('span');
  filterSep.className = 'v2-filter-sep';
  filterSep.setAttribute('aria-hidden', 'true');
  filterSep.hidden = true;

  var sponsorGroup = document.createElement('div');
  sponsorGroup.className = 'v2-filter-group';
  sponsorGroup.setAttribute('role', 'group');
  sponsorGroup.hidden = true;

  var sponsorLabel = document.createElement('span');
  sponsorLabel.className = 'v2-filter-label';
  var sponsorChipsWrap = document.createElement('div');
  sponsorChipsWrap.className = 'v2-chip-row';
  sponsorGroup.appendChild(sponsorLabel);
  sponsorGroup.appendChild(sponsorChipsWrap);

  var filterMeta = document.createElement('div');
  filterMeta.className = 'v2-filter-meta';
  filterMeta.hidden = true;

  var filterSummary = document.createElement('span');
  filterSummary.className = 'v2-filter-summary';
  filterSummary.setAttribute('role', 'status');

  var clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'v2-clear-btn';
  clearBtn.addEventListener('click', function () {
    clearFilters();
  });

  filterMeta.appendChild(filterSummary);
  filterMeta.appendChild(clearBtn);

  var VENDOR_STRINGS = {
    en: { show: 'Vendors', title: 'Toggle inline vendor badges on budget rows' },
    nl: { show: 'Leveranciers', title: 'Toon of verberg leveranciers op budgetregels' },
    id: { show: 'Vendor', title: 'Tampilkan atau sembunyikan label vendor pada baris anggaran' }
  };

  function trVendor(key) {
    var lang = v2.getLang ? v2.getLang() : 'en';
    var dict = VENDOR_STRINGS[lang] || VENDOR_STRINGS.en;
    return dict[key] || VENDOR_STRINGS.en[key] || key;
  }

  var showVendors = false;

  var vendorBtn = document.createElement('button');
  vendorBtn.type = 'button';
  vendorBtn.className = 'v2-chip v2-chip-vendor';
  vendorBtn.setAttribute('aria-pressed', 'false');
  vendorBtn.addEventListener('click', function () {
    showVendors = !showVendors;
    vendorBtn.classList.toggle('active', showVendors);
    vendorBtn.setAttribute('aria-pressed', String(showVendors));
    refreshVendorBadges();
  });

  function refreshVendorBadges() {
    vendorBtn.textContent = trVendor('show');
    vendorBtn.title = trVendor('title');
    var entries = renderedRowsAndItems();
    var anyVendors = false;
    entries.forEach(function (entry) {
      var vendorName = String((entry.item && entry.item.vendor) || '').trim();
      if (vendorName) anyVendors = true;
      var td = entry.tr.children[0];
      if (!td) return;
      var badge = td.querySelector('.v2-vendor-badge');
      if (!showVendors || !vendorName || !isModern()) {
        if (badge) badge.remove();
        return;
      }
      if (!badge) {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'v2-only v2-vendor-badge';
        badge.addEventListener('click', function () {
          if (v2.setBudgetSearch) {
            v2.setBudgetSearch(badge.dataset.vendor || '');
          }
        });
        td.appendChild(badge);
      }
      badge.dataset.vendor = vendorName;
      badge.textContent = vendorName;
    });
    vendorBtn.hidden = !anyVendors;
  }

  filterBar.appendChild(statusGroup);
  filterBar.appendChild(filterSep);
  filterBar.appendChild(sponsorGroup);
  filterBar.appendChild(vendorBtn);
  filterBar.appendChild(filterMeta);

  // Empty-filter notice sits outside <table> so #budgetBody tr locators stay untouched.
  var filterEmpty = document.createElement('div');
  filterEmpty.id = 'v2FilterEmpty';
  filterEmpty.className = 'v2-only v2-filter-empty';
  filterEmpty.setAttribute('role', 'status');
  filterEmpty.hidden = true;

  var filterEmptyText = document.createElement('span');
  var filterEmptyClear = document.createElement('button');
  filterEmptyClear.type = 'button';
  filterEmptyClear.className = 'v2-clear-btn';
  filterEmptyClear.addEventListener('click', function () {
    clearFilters();
  });
  filterEmpty.appendChild(filterEmptyText);
  filterEmpty.appendChild(filterEmptyClear);

  var tableWrap = panel.querySelector('.table-wrap');
  if (tableWrap && tableWrap.parentNode) {
    tableWrap.parentNode.insertBefore(filterBar, tableWrap);
    tableWrap.parentNode.insertBefore(filterEmpty, tableWrap.nextSibling);
  }

  /* ----------------------------------------------------------------------
     Item classification & sponsor matching helpers
     ---------------------------------------------------------------------- */
  function itemStatus(item) {
    var tot = v2.lineTotalMinor(item);
    var paid = v2.toMinor(item.paid);
    if (paid <= 0) return 'unpaid';
    if (tot > 0 && paid < tot) return 'partial';
    return 'paid';
  }

  function itemComboKey(item) {
    var ids = (item.sponsors || []).slice();
    return ids.join(',');
  }

  function itemSplitGroupLabel(item, byId) {
    var ids = item.sponsors || [];
    if (!ids.length) return v2.t('sp.unassigned');
    var codes = ids.map(function (id) { return v2.sponsorCode(byId[id]); });
    return codes.join(' + ') + (codes.length > 1 ? ' ' + v2.t('sp.shared') : '');
  }

  function matchesStatus(item, filter) {
    if (filter === 'all') return true;
    return itemStatus(item) === filter;
  }

  function matchesSponsor(item, filter) {
    if (filter === 'all') return true;
    var ids = item.sponsors || [];
    if (filter === '__unassigned__') return ids.length === 0;
    if (filter.indexOf('__combo__:') === 0) {
      return itemComboKey(item) === filter.slice('__combo__:'.length);
    }
    return ids.indexOf(filter) !== -1;
  }

  function currentItemsById() {
    var map = {};
    var items = (v2.getState().budgetItems || []);
    for (var i = 0; i < items.length; i += 1) {
      if (items[i] && items[i].id) map[items[i].id] = items[i];
    }
    return map;
  }

  function renderedRowsAndItems() {
    var byId = currentItemsById();
    var rows = budgetBody.querySelectorAll('tr[data-item-id]');
    var list = [];
    for (var i = 0; i < rows.length; i += 1) {
      var id = rows[i].dataset.itemId;
      var item = byId[id];
      if (item) list.push({ tr: rows[i], item: item });
    }
    return list;
  }

  function pruneStaleSponsorFilter() {
    if (sponsorFilter === 'all' || sponsorFilter === '__unassigned__') return;
    var sponsors = v2.getSponsors();
    if (sponsorFilter.indexOf('__combo__:') === 0) {
      var combo = sponsorFilter.slice('__combo__:'.length);
      var items = v2.getState().budgetItems || [];
      var found = items.some(function (it) { return itemComboKey(it) === combo; });
      if (!found) sponsorFilter = 'all';
      return;
    }
    var exists = sponsors.some(function (sp) { return sp.id === sponsorFilter; });
    if (!exists) sponsorFilter = 'all';
  }

  function makeSponsorChip(filterValue, label, count, title) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'v2-chip' + (sponsorFilter === filterValue ? ' active' : '');
    btn.setAttribute('data-sponsor', filterValue);
    btn.setAttribute('aria-pressed', sponsorFilter === filterValue ? 'true' : 'false');
    if (title) btn.title = title;

    var txt = document.createElement('span');
    txt.className = 'v2-chip-text';
    txt.textContent = label;
    btn.appendChild(txt);

    if (typeof count === 'number') {
      var cnt = document.createElement('span');
      cnt.className = 'v2-chip-count';
      cnt.textContent = String(count);
      btn.appendChild(cnt);
    }

    btn.addEventListener('click', function () {
      sponsorFilter = (sponsorFilter === filterValue && filterValue !== 'all') ? 'all' : filterValue;
      applyFiltersAndSync(true);
    });
    return btn;
  }

  function renderFilterBar(entries) {
    statusGroup.setAttribute('aria-label', v2.t('v2.status'));
    statusLabel.textContent = v2.t('v2.status');
    sponsorGroup.setAttribute('aria-label', v2.t('v2.sponsors'));
    sponsorLabel.textContent = v2.t('v2.sponsors');
    clearBtn.textContent = v2.t('v2.clear');
    filterEmptyText.textContent = v2.t('b.nomatch');
    filterEmptyClear.textContent = v2.t('v2.clear');

    // Status counts reflect the currently rendered (search-matched) rows under
    // the active sponsor filter so clicking another status chip stays truthful.
    var statusCounts = { all: 0, unpaid: 0, partial: 0, paid: 0 };
    entries.forEach(function (entry) {
      if (!matchesSponsor(entry.item, sponsorFilter)) return;
      statusCounts.all += 1;
      statusCounts[itemStatus(entry.item)] += 1;
    });

    STATUS_MODES.forEach(function (mode) {
      var slot = statusButtons[mode.key];
      var on = statusFilter === mode.key;
      slot.txt.textContent = v2.t(slot.i18n);
      slot.cnt.textContent = String(statusCounts[mode.key]);
      slot.btn.classList.toggle('active', on);
      slot.btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    // Sponsor chips built dynamically from v2.getSponsors().
    var sponsors = v2.getSponsors();
    var sponsorsOn = !v2.isSponsorsEnabled || v2.isSponsorsEnabled();
    if (!sponsorsOn && sponsorFilter !== 'all') {
      sponsorFilter = 'all';
    }
    var showSponsors = sponsorsOn && (sponsors.length > 0 || sponsorFilter !== 'all');
    sponsorGroup.hidden = !showSponsors;
    filterSep.hidden = !showSponsors;

    sponsorChipsWrap.textContent = '';
    if (showSponsors) {
      var statusMatched = entries.filter(function (e) { return matchesStatus(e.item, statusFilter); });
      var unassignedCount = 0;
      var bySponsorCount = {};
      statusMatched.forEach(function (e) {
        var ids = e.item.sponsors || [];
        if (!ids.length) {
          unassignedCount += 1;
        } else {
          ids.forEach(function (id) {
            bySponsorCount[id] = (bySponsorCount[id] || 0) + 1;
          });
        }
      });

      sponsorChipsWrap.appendChild(
        makeSponsorChip('all', v2.t('v2.all'), statusMatched.length, '')
      );
      sponsors.forEach(function (sp) {
        sponsorChipsWrap.appendChild(
          makeSponsorChip(sp.id, v2.sponsorCode(sp), bySponsorCount[sp.id] || 0, v2.sponsorLabel(sp))
        );
      });
      if (unassignedCount > 0 || sponsorFilter === '__unassigned__') {
        sponsorChipsWrap.appendChild(
          makeSponsorChip('__unassigned__', v2.t('sp.unassigned'), unassignedCount, '')
        );
      }
      if (sponsorFilter.indexOf('__combo__:') === 0) {
        var comboIds = sponsorFilter.slice('__combo__:'.length).split(',');
        var spMap = {};
        sponsors.forEach(function (sp) { spMap[sp.id] = sp; });
        var comboLabel = comboIds.map(function (id) { return v2.sponsorCode(spMap[id]); }).join(' + ');
        var comboCount = statusMatched.filter(function (e) {
          return matchesSponsor(e.item, sponsorFilter);
        }).length;
        sponsorChipsWrap.appendChild(
          makeSponsorChip(sponsorFilter, comboLabel, comboCount, comboLabel)
        );
      }
    }
  }

  function applyRowFilter(entries, forceHideFocused) {
    var active = isModern() && isFilterActive();
    var shownCount = 0;
    var activeEl = document.activeElement;

    entries.forEach(function (entry) {
      var visible = !active || (
        matchesStatus(entry.item, statusFilter) &&
        matchesSponsor(entry.item, sponsorFilter)
      );
      // Avoid yanking a row away mid-keystroke while the user is typing inside it.
      if (!visible && !forceHideFocused && activeEl && entry.tr.contains(activeEl)) {
        visible = true;
      }
      entry.tr.classList.toggle('v2-filtered-out', !visible);
      if (visible) shownCount += 1;
    });

    if (active) {
      filterSummary.textContent = shownCount + ' / ' + entries.length;
      filterMeta.hidden = false;
      filterEmpty.hidden = !(entries.length > 0 && shownCount === 0);
    } else {
      filterSummary.textContent = '';
      filterMeta.hidden = true;
      filterEmpty.hidden = true;
    }
    refreshVendorBadges();
  }

  /* ----------------------------------------------------------------------
     4. Interactive #splitList click-to-filter
     Never alters li.children[0].textContent or DOM children so readSplit()
     and Playwright assertions remain 100% intact.
     ---------------------------------------------------------------------- */
  var decoratingSplit = false;

  function resolveSplitTarget(li) {
    if (!li) return null;
    var fill = li.querySelector('.share-fill');
    if (fill && fill.classList.contains('unassigned')) {
      return '__unassigned__';
    }
    var first = li.children[0];
    var label = first ? first.textContent : '';
    if (!label) return null;
    if (label === v2.t('sp.unassigned')) return '__unassigned__';

    var sponsors = v2.getSponsors();
    for (var i = 0; i < sponsors.length; i += 1) {
      if (v2.sponsorLabel(sponsors[i]) === label || v2.sponsorCode(sponsors[i]) === label) {
        return sponsors[i].id;
      }
    }

    // Shared group row (e.g. "Rose + Ivy (shared)"): match exact sponsor combo.
    var byId = {};
    sponsors.forEach(function (s) { byId[s.id] = s; });
    var items = v2.getState().budgetItems || [];
    for (var j = 0; j < items.length; j += 1) {
      if (itemSplitGroupLabel(items[j], byId) === label) {
        return '__combo__:' + itemComboKey(items[j]);
      }
    }
    return null;
  }

  function decorateSplitList() {
    if (!splitList || decoratingSplit) return;
    decoratingSplit = true;
    try {
      var modern = isModern();
      var lis = splitList.querySelectorAll('li');
      for (var i = 0; i < lis.length; i += 1) {
        var li = lis[i];
        if (!modern) {
          li.classList.remove('v2-split-row', 'v2-split-active');
          li.removeAttribute('role');
          li.removeAttribute('tabindex');
          li.removeAttribute('aria-pressed');
          delete li.dataset.v2SplitTarget;
          continue;
        }
        var target = resolveSplitTarget(li);
        if (target) {
          var active = sponsorFilter === target;
          li.dataset.v2SplitTarget = target;
          li.classList.add('v2-split-row');
          li.classList.toggle('v2-split-active', active);
          li.setAttribute('role', 'button');
          li.setAttribute('tabindex', '0');
          li.setAttribute('aria-pressed', active ? 'true' : 'false');
        } else {
          li.classList.remove('v2-split-row', 'v2-split-active');
          li.removeAttribute('role');
          li.removeAttribute('tabindex');
          li.removeAttribute('aria-pressed');
          delete li.dataset.v2SplitTarget;
        }
      }
    } finally {
      decoratingSplit = false;
    }
  }

  function activateSplitRow(li) {
    if (!isModern() || !li) return;
    var target = li.dataset.v2SplitTarget || resolveSplitTarget(li);
    if (!target) return;
    var turningOn = sponsorFilter !== target;
    sponsorFilter = turningOn ? target : 'all';
    applyFiltersAndSync(true);
    if (turningOn && filterBar && typeof filterBar.scrollIntoView === 'function') {
      var rect = filterBar.getBoundingClientRect();
      if (rect.top < 0 || rect.top > window.innerHeight) {
        var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        filterBar.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
      }
    }
  }

  if (splitList) {
    splitList.addEventListener('click', function (ev) {
      if (!isModern()) return;
      var li = ev.target && ev.target.closest ? ev.target.closest('li') : null;
      if (li && splitList.contains(li)) activateSplitRow(li);
    });
    splitList.addEventListener('keydown', function (ev) {
      if (!isModern()) return;
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var li = ev.target && ev.target.closest ? ev.target.closest('li') : null;
      if (li && splitList.contains(li)) {
        ev.preventDefault();
        activateSplitRow(li);
      }
    });

    if (typeof MutationObserver !== 'undefined') {
      var splitObserver = new MutationObserver(function () {
        decorateSplitList();
      });
      splitObserver.observe(splitList, { childList: true });
    }
  }

  /* ----------------------------------------------------------------------
     Unified sync & event wiring
     ---------------------------------------------------------------------- */
  function clearFilters() {
    statusFilter = 'all';
    sponsorFilter = 'all';
    applyFiltersAndSync(true);
  }

  function applyFiltersAndSync(forceHideFocused) {
    pruneStaleSponsorFilter();
    var entries = renderedRowsAndItems();
    renderFilterBar(entries);
    applyRowFilter(entries, !!forceHideFocused);
    decorateSplitList();
  }

  function syncAll(forceHideFocused) {
    if (!isModern()) {
      statusFilter = 'all';
      sponsorFilter = 'all';
      var rows = budgetBody.querySelectorAll('tr.v2-filtered-out');
      for (var i = 0; i < rows.length; i += 1) {
        rows[i].classList.remove('v2-filtered-out');
      }
      filterEmpty.hidden = true;
      decorateSplitList();
      return;
    }
    updatePreviews();
    updateSummaryPaid();
    applyFiltersAndSync(!!forceHideFocused);
  }

  document.addEventListener('soiree:rendered', function (ev) {
    var sec = ev && ev.detail && ev.detail.section;
    if (sec === 'budget' || sec === 'budget-totals' || !sec) {
      syncAll(sec === 'budget');
    }
  });

  document.addEventListener('soiree:design', function () {
    syncAll(true);
  });

  document.addEventListener('soiree:tab', function (ev) {
    if (ev && ev.detail && ev.detail.tab === 'budget') {
      syncAll(false);
    }
  });

  if (typeof v2.onLanguage === 'function') {
    v2.onLanguage(function () {
      syncAll(false);
    });
  }

  // Immediate preview updates on settings input/blur (including invalid states).
  [ceilingInput, inflationInput, rateInput].forEach(function (inp) {
    if (!inp) return;
    inp.addEventListener('input', updatePreviews);
    inp.addEventListener('blur', updatePreviews);
  });

  // Reset v2 filters when adding a budget line so the new empty row is visible.
  if (addBudgetRow) {
    addBudgetRow.addEventListener('click', function () {
      statusFilter = 'all';
      sponsorFilter = 'all';
    });
  }

  // Re-evaluate hidden rows when leaving a row edited under an active filter.
  budgetBody.addEventListener('focusout', function () {
    if (!isModern() || !isFilterActive()) return;
    setTimeout(function () {
      applyFiltersAndSync(false);
    }, 0);
  });

  // Sponsor grid edits can rename a sponsor without emitting soiree:rendered.
  if (sponsorGrid) {
    sponsorGrid.addEventListener('input', function () {
      if (!isModern()) return;
      applyFiltersAndSync(false);
    });
  }

  if (splitEvenly) {
    splitEvenly.addEventListener('change', function () {
      decorateSplitList();
    });
  }

  if (budgetSearch) {
    budgetSearch.addEventListener('input', function () {
      if (!isModern()) return;
      applyFiltersAndSync(false);
    });
  }

  // Initial sync after app.js has completed its first render.
  syncAll(true);
})();
