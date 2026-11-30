(function () {
  'use strict';

  var CACHE_KEY = 'tt_2026_w46_chol_age_flip_v1';
  var DATA_URL = './data.json';
  var FETCH_TIMEOUT_MS = 6000;

  var chartData = null;
  var activePointKey = null;
  var isCoarsePointer = false;

  var statusBanner = document.getElementById('status-banner');
  var chartContainer = document.getElementById('chart-container');
  var tooltipEl = document.getElementById('chart-tooltip');
  var tooltipBody = document.getElementById('tooltip-body');
  var tooltipCloseBtn = document.getElementById('tooltip-close');

  function detectCoarsePointer() {
    if (window.matchMedia) {
      isCoarsePointer = window.matchMedia('(hover: none), (pointer: coarse)').matches;
    }
  }

  function safeSessionGet(key) {
    try {
      return window.sessionStorage ? window.sessionStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function safeSessionSet(key, val) {
    try {
      if (window.sessionStorage) {
        window.sessionStorage.setItem(key, val);
      }
    } catch (e) {
      /* ignore storage errors in restricted iframes */
    }
  }

  function validatePayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return false;
    }
    if (!payload.meta || !Array.isArray(payload.meta.bins) || payload.meta.bins.length === 0) {
      return false;
    }
    if (!Array.isArray(payload.series) || payload.series.length !== 2) {
      return false;
    }
    for (var i = 0; i < payload.series.length; i++) {
      if (!Array.isArray(payload.series[i].points) || payload.series[i].points.length !== payload.meta.bins.length) {
        return false;
      }
    }
    return true;
  }

  function setStatus(message, isError) {
    if (!statusBanner) {
      return;
    }
    statusBanner.textContent = message;
    statusBanner.classList.remove('is-hidden');
    if (isError) {
      statusBanner.classList.add('is-error');
    } else {
      statusBanner.classList.remove('is-error');
    }
  }

  function hideStatus() {
    if (statusBanner) {
      statusBanner.classList.add('is-hidden');
    }
  }

  function fetchWithTimeout(url, timeoutMs) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timerId = null;
    var opts = { cache: 'no-cache' };
    if (controller) {
      opts.signal = controller.signal;
      timerId = window.setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }
    return fetch(url, opts).then(function (res) {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      if (!res.ok) {
        throw new Error('HTTP ' + res.status + ' while loading ' + url);
      }
      return res.json();
    }).catch(function (err) {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      throw err;
    });
  }

  function loadData() {
    var cached = safeSessionGet(CACHE_KEY);
    if (cached) {
      try {
        var parsedCache = JSON.parse(cached);
        if (validatePayload(parsedCache)) {
          chartData = parsedCache;
          hideStatus();
          renderChart();
          return;
        }
      } catch (e) {
        /* fall through to network fetch */
      }
    }

    if (window.location && window.location.protocol === 'file:') {
      setStatus(
        'Browsers block local file fetches over file://. Run "python -m http.server 8000" in this folder and open http://localhost:8000.',
        true
      );
      return;
    }

    fetchWithTimeout(DATA_URL, FETCH_TIMEOUT_MS)
      .then(function (payload) {
        if (!validatePayload(payload)) {
          throw new Error('Unexpected data.json schema.');
        }
        chartData = payload;
        safeSessionSet(CACHE_KEY, JSON.stringify(payload));
        hideStatus();
        renderChart();
      })
      .catch(function (err) {
        setStatus('Could not load ./data.json (' + err.message + '). Verify data.json sits beside index.html.', true);
      });
  }

  function createSvgEl(tag, attrs, textContent) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    if (textContent !== undefined && textContent !== null) {
      el.textContent = String(textContent);
    }
    return el;
  }

  function formatNumber(n) {
    return Number(n).toLocaleString('en-US');
  }

  function buildTooltipHtml(seriesObj, pt) {
    var deltaText;
    if (pt.bin === seriesObj.baseline_bin) {
      deltaText = 'serves as this group\'s reference baseline (1.00x).';
    } else if (pt.pct_vs_baseline > 0) {
      deltaText = 'carries ' + pt.pct_vs_baseline + '% higher mortality than the 200-219 mg/dL baseline (' + pt.relative_risk.toFixed(2) + 'x).';
    } else if (pt.pct_vs_baseline < 0) {
      deltaText = 'carries ' + Math.abs(pt.pct_vs_baseline) + '% lower mortality than the 200-219 mg/dL baseline (' + pt.relative_risk.toFixed(2) + 'x).';
    } else {
      deltaText = 'matches the 200-219 mg/dL baseline (' + pt.relative_risk.toFixed(2) + 'x).';
    }

    return (
      '<div class="tt-header">' +
        '<span class="tt-swatch" style="background:' + seriesObj.color + '"></span>' +
        '<span>' + seriesObj.label + ': ' + pt.bin + ' mg/dL</span>' +
      '</div>' +
      '<p class="tt-lead">' +
        'This bracket ' + deltaText + ' Age-adjusted mortality is <strong>' + pt.all_cause_rate.toFixed(1) + '</strong> deaths per 1,000 person-years.' +
      '</p>' +
      '<p class="tt-meta">' +
        'Heart disease: <strong>' + pt.heart_rate.toFixed(1) + '</strong> &nbsp;|&nbsp; ' +
        'Cancer: <strong>' + pt.cancer_rate.toFixed(1) + '</strong> &nbsp;|&nbsp; ' +
        'Other: <strong>' + pt.other_rate.toFixed(1) + '</strong><br>' +
        'Sample: ' + formatNumber(pt.n) + ' adults (' + formatNumber(pt.deaths) + ' deaths, ' + pt.weighted_share_pct.toFixed(1) + '% weighted share)' +
      '</p>'
    );
  }

  function positionTooltip(anchorX, anchorY) {
    var margin = 10;
    var offset = 14;
    var vw = window.innerWidth;
    var vh = window.innerHeight;

    tooltipEl.style.left = '0px';
    tooltipEl.style.top = '0px';
    var rect = tooltipEl.getBoundingClientRect();
    var tw = rect.width || 260;
    var th = rect.height || 120;

    var left = anchorX + offset;
    if (left + tw > vw - margin) {
      left = anchorX - tw - offset;
    }
    if (left < margin) {
      left = margin;
    }
    if (left + tw > vw - margin) {
      left = Math.max(margin, vw - tw - margin);
    }

    var top = anchorY - th - offset;
    if (top < margin) {
      top = anchorY + offset;
    }
    if (top + th > vh - margin) {
      top = Math.max(margin, vh - th - margin);
    }

    tooltipEl.style.left = Math.round(left) + 'px';
    tooltipEl.style.top = Math.round(top) + 'px';
  }

  function clearActiveStates() {
    var activeNodes = chartContainer.querySelectorAll('.point-group.is-active');
    for (var i = 0; i < activeNodes.length; i++) {
      activeNodes[i].classList.remove('is-active');
    }
    var guides = chartContainer.querySelectorAll('.hover-guide.is-visible');
    for (var j = 0; j < guides.length; j++) {
      guides[j].classList.remove('is-visible');
    }
    activePointKey = null;
  }

  function hideTooltip() {
    tooltipEl.classList.remove('is-visible');
    tooltipEl.setAttribute('aria-hidden', 'true');
    clearActiveStates();
  }

  function showTooltip(seriesObj, pt, groupEl, guideEl, clientX, clientY) {
    clearActiveStates();
    if (groupEl) {
      groupEl.classList.add('is-active');
    }
    if (guideEl) {
      guideEl.classList.add('is-visible');
    }
    activePointKey = seriesObj.id + ':' + pt.bin;
    tooltipBody.innerHTML = buildTooltipHtml(seriesObj, pt);
    tooltipEl.classList.add('is-visible');
    tooltipEl.setAttribute('aria-hidden', 'false');
    positionTooltip(clientX, clientY);
  }

  function renderChart() {
    if (!chartData || !chartContainer) {
      return;
    }

    hideTooltip();
    chartContainer.innerHTML = '';

    var containerWidth = chartContainer.clientWidth || 1117;
    var isCompact = containerWidth < 680;

    var W = isCompact ? 560 : 1117;
    var H = isCompact ? 380 : 418;

    var pad = isCompact
      ? { top: 28, right: 24, bottom: 58, left: 56 }
      : { top: 26, right: 128, bottom: 56, left: 82 };

    var plotW = W - pad.left - pad.right;
    var plotH = H - pad.top - pad.bottom;

    var yMin = 0.78;
    var yMax = 2.08;
    var bins = chartData.meta.bins;
    var nBins = bins.length;
    var stepX = plotW / nBins;

    function xPos(idx) {
      return pad.left + stepX * (idx + 0.5);
    }

    function yPos(val) {
      return pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
    }

    var svg = createSvgEl('svg', {
      'class': 'chart-svg',
      'viewBox': '0 0 ' + W + ' ' + H,
      'role': 'img',
      'aria-label': 'Dual line chart comparing relative mortality risk by total cholesterol for adults 18-59 and adults 60+'
    });

    /* 1. Clinical high zone shaded band (240-259 and 260+) */
    var bandStartIdx = chartData.meta.clinical_high_start_index;
    var bandX = pad.left + bandStartIdx * stepX;
    var bandW = (nBins - bandStartIdx) * stepX;
    svg.appendChild(createSvgEl('rect', {
      x: bandX.toFixed(1),
      y: pad.top,
      width: bandW.toFixed(1),
      height: plotH,
      fill: '#EFE6DC'
    }));

    svg.appendChild(createSvgEl('text', {
      x: (bandX + bandW / 2).toFixed(1),
      y: pad.top + (isCompact ? 16 : 18),
      'text-anchor': 'middle',
      'font-size': isCompact ? '10.5' : '12.5',
      'font-weight': '600',
      'fill': '#4A5568',
      'font-family': 'Poppins, sans-serif'
    }, 'Clinical high zone (240+ mg/dL)'));

    /* 2. Baseline horizontal dotted reference line at 1.0x */
    var yBase = yPos(1.0);
    svg.appendChild(createSvgEl('line', {
      x1: pad.left,
      y1: yBase.toFixed(1),
      x2: pad.left + plotW,
      y2: yBase.toFixed(1),
      stroke: '#8A8175',
      'stroke-width': '1.25',
      'stroke-dasharray': '2.5 4'
    }));

    svg.appendChild(createSvgEl('text', {
      x: (pad.left + 6).toFixed(1),
      y: (yBase - 7).toFixed(1),
      'text-anchor': 'start',
      'font-size': isCompact ? '10.5' : '12',
      'font-weight': '500',
      'fill': '#6B7280',
      'font-family': 'Poppins, sans-serif'
    }, 'Baseline (1.0x)'));

    /* 3. Y-axis ticks (no heavy spine or gridlines) */
    var yTicks = [0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0];
    for (var t = 0; t < yTicks.length; t++) {
      var tickVal = yTicks[t];
      var ty = yPos(tickVal);
      svg.appendChild(createSvgEl('text', {
        x: (pad.left - 10).toFixed(1),
        y: (ty + 4).toFixed(1),
        'text-anchor': 'end',
        'font-size': isCompact ? '11.5' : '13',
        'font-weight': tickVal === 1.0 ? '600' : '400',
        'fill': tickVal === 1.0 ? '#1F2933' : '#4A5568',
        'font-family': 'Poppins, sans-serif'
      }, tickVal.toFixed(1) + 'x'));
    }

    /* Y-axis title */
    var yTitleX = isCompact ? 14 : 20;
    var yTitleY = pad.top + plotH / 2;
    var yTitleGroup = createSvgEl('g', {
      transform: 'translate(' + yTitleX + ',' + yTitleY.toFixed(1) + ') rotate(-90)'
    });
    yTitleGroup.appendChild(createSvgEl('text', {
      x: 0,
      y: 0,
      'text-anchor': 'middle',
      'font-size': isCompact ? '11' : '12.5',
      'font-weight': '600',
      'fill': '#4A5568',
      'font-family': 'Poppins, sans-serif'
    }, 'Relative Mortality Risk'));
    if (!isCompact) {
      yTitleGroup.appendChild(createSvgEl('text', {
        x: 0,
        y: 16,
        'text-anchor': 'middle',
        'font-size': '11.5',
        'font-weight': '400',
        'fill': '#6B7280',
        'font-family': 'Poppins, sans-serif'
      }, '(200-219 mg/dL = 1.0x)'));
    }
    svg.appendChild(yTitleGroup);

    /* 4. Subtle bottom baseline & X-axis labels */
    svg.appendChild(createSvgEl('line', {
      x1: pad.left,
      y1: (pad.top + plotH).toFixed(1),
      x2: pad.left + plotW,
      y2: (pad.top + plotH).toFixed(1),
      stroke: '#D8D3C8',
      'stroke-width': '1'
    }));

    var guideLines = [];
    for (var b = 0; b < nBins; b++) {
      var bx = xPos(b);
      var guide = createSvgEl('line', {
        'class': 'hover-guide',
        x1: bx.toFixed(1),
        y1: pad.top,
        x2: bx.toFixed(1),
        y2: (pad.top + plotH).toFixed(1)
      });
      svg.appendChild(guide);
      guideLines.push(guide);

      svg.appendChild(createSvgEl('text', {
        x: bx.toFixed(1),
        y: (pad.top + plotH + 22).toFixed(1),
        'text-anchor': 'middle',
        'font-size': isCompact ? '10.5' : '13',
        'font-weight': bins[b] === '200-219' ? '600' : '400',
        'fill': bins[b] === '200-219' ? '#1F2933' : '#4A5568',
        'font-family': 'Poppins, sans-serif'
      }, bins[b]));
    }

    svg.appendChild(createSvgEl('text', {
      x: (pad.left + plotW / 2).toFixed(1),
      y: (H - 8).toFixed(1),
      'text-anchor': 'middle',
      'font-size': isCompact ? '11.5' : '13.5',
      'font-weight': '600',
      'fill': '#4A5568',
      'font-family': 'Poppins, sans-serif'
    }, 'Total Cholesterol (mg/dL)'));

    /* 5. Draw lines (older first, then young on top) */
    var drawOrder = [chartData.series[1], chartData.series[0]];
    for (var sIdx = 0; sIdx < drawOrder.length; sIdx++) {
      var sObj = drawOrder[sIdx];
      var pathCmds = [];
      for (var p = 0; p < sObj.points.length; p++) {
        var px = xPos(p);
        var py = yPos(sObj.points[p].relative_risk);
        pathCmds.push((p === 0 ? 'M ' : 'L ') + px.toFixed(1) + ' ' + py.toFixed(1));
      }
      svg.appendChild(createSvgEl('path', {
        d: pathCmds.join(' '),
        fill: 'none',
        stroke: sObj.color,
        'stroke-width': isCompact ? '3' : '3.5',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      }));
    }

    /* 6. Direct value labels and interactive points */
    var youngPts = chartData.series[0].points;
    var olderPts = chartData.series[1].points;

    for (var si = 0; si < drawOrder.length; si++) {
      var seriesObj = drawOrder[si];
      var isYoung = seriesObj.id === 'age_18_59';

      for (var pi = 0; pi < seriesObj.points.length; pi++) {
        (function (sItem, ptItem, binIdx) {
          var cx = xPos(binIdx);
          var cy = yPos(ptItem.relative_risk);

          /* Compute non-overlapping label offset */
          var dy;
          if (binIdx === 4) {
            /* Shared baseline crossing at 200-219 (1.00x) */
            dy = isYoung ? -14 : 21;
          } else if (isYoung) {
            dy = -13;
          } else {
            /* Older adults sit below or equal to young across all bins */
            dy = binIdx === 0 ? -13 : 21;
          }

          /* Keep compact mobile clean by labeling key turning points & ends, all points on desktop */
          var showLabel = !isCompact || binIdx === 0 || binIdx === 2 || binIdx === 4 || binIdx === 6 || binIdx === 7;
          if (showLabel) {
            svg.appendChild(createSvgEl('text', {
              x: cx.toFixed(1),
              y: (cy + dy).toFixed(1),
              'text-anchor': 'middle',
              'font-size': isCompact ? '10.5' : '12.5',
              'font-weight': (binIdx === 0 || binIdx === 7 || binIdx === 4) ? '600' : '500',
              'fill': isYoung ? '#9C420E' : '#164B63',
              'font-family': 'Poppins, sans-serif',
              'pointer-events': 'none'
            }, ptItem.relative_risk.toFixed(2) + 'x'));
          }

          var g = createSvgEl('g', {
            'class': 'point-group',
            'tabindex': '0',
            'role': 'button',
            'aria-label': sItem.label + ', ' + ptItem.bin + ' mg/dL, relative risk ' + ptItem.relative_risk.toFixed(2) + 'x'
          });

          g.appendChild(createSvgEl('circle', {
            'class': 'point-marker',
            cx: cx.toFixed(1),
            cy: cy.toFixed(1),
            r: isCompact ? '4.5' : '5.2',
            fill: sItem.color,
            stroke: '#FAF8F5',
            'stroke-width': '1.5'
          }));

          /* Generous transparent hit target for comfortable mobile touch & mouse hover */
          var hit = createSvgEl('circle', {
            'class': 'point-hit',
            cx: cx.toFixed(1),
            cy: cy.toFixed(1),
            r: isCompact ? '20' : '18'
          });
          g.appendChild(hit);

          function openFromEvent(evt) {
            var rect = hit.getBoundingClientRect();
            var anchorX = (evt && typeof evt.clientX === 'number' && evt.clientX > 0)
              ? evt.clientX
              : rect.left + rect.width / 2;
            var anchorY = (evt && typeof evt.clientY === 'number' && evt.clientY > 0)
              ? evt.clientY
              : rect.top + rect.height / 2;
            showTooltip(sItem, ptItem, g, guideLines[binIdx], anchorX, anchorY);
          }

          g.addEventListener('mouseenter', function (evt) {
            if (!isCoarsePointer) {
              openFromEvent(evt);
            }
          });

          g.addEventListener('mousemove', function (evt) {
            if (!isCoarsePointer && activePointKey === sItem.id + ':' + ptItem.bin) {
              positionTooltip(evt.clientX, evt.clientY);
            }
          });

          g.addEventListener('mouseleave', function () {
            if (!isCoarsePointer) {
              hideTooltip();
            }
          });

          g.addEventListener('click', function (evt) {
            evt.stopPropagation();
            var thisKey = sItem.id + ':' + ptItem.bin;
            if (activePointKey === thisKey) {
              hideTooltip();
            } else {
              openFromEvent(evt);
            }
          });

          g.addEventListener('keydown', function (evt) {
            if (evt.key === 'Enter' || evt.key === ' ') {
              evt.preventDefault();
              openFromEvent(evt);
            }
          });

          svg.appendChild(g);
        })(seriesObj, seriesObj.points[pi], pi);
      }

      /* Direct right-end series labels on desktop/tablet */
      if (!isCompact) {
        var lastPt = seriesObj.points[nBins - 1];
        var endX = xPos(nBins - 1) + 14;
        var endY = yPos(lastPt.relative_risk);
        svg.appendChild(createSvgEl('text', {
          x: endX.toFixed(1),
          y: (endY + 4).toFixed(1),
          'text-anchor': 'start',
          'font-size': '14',
          'font-weight': '700',
          'fill': seriesObj.color,
          'font-family': 'Poppins, sans-serif'
        }, seriesObj.label));
      }
    }

    chartContainer.appendChild(svg);
  }

  /* Global touch & accessibility dismissal handlers */
  if (tooltipCloseBtn) {
    tooltipCloseBtn.addEventListener('click', function (evt) {
      evt.stopPropagation();
      hideTooltip();
    });
  }

  if (tooltipEl) {
    tooltipEl.addEventListener('click', function (evt) {
      evt.stopPropagation();
      if (isCoarsePointer) {
        hideTooltip();
      }
    });
  }

  document.addEventListener('pointerdown', function (evt) {
    if (!activePointKey) {
      return;
    }
    var target = evt.target;
    if (tooltipEl && tooltipEl.contains(target)) {
      return;
    }
    if (target && target.closest && target.closest('.point-group')) {
      return;
    }
    hideTooltip();
  });

  window.addEventListener('scroll', function () {
    if (activePointKey) {
      hideTooltip();
    }
  }, { passive: true });

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    detectCoarsePointer();
    hideTooltip();
    if (resizeTimer) {
      window.clearTimeout(resizeTimer);
    }
    resizeTimer = window.setTimeout(function () {
      renderChart();
    }, 120);
  });

  document.addEventListener('keydown', function (evt) {
    if (evt.key === 'Escape' && activePointKey) {
      hideTooltip();
    }
  });

  detectCoarsePointer();
  loadData();
})();
