// calcpad-rs: picking points on a dimension figure (a ```dim fence, calcpad-sheet/src/dim.rs) in the preview.
//
// With a mouse over a figure the preview shows the pointer's position in the picture's pixels (the figure's
// coordinates). A drag draws a new dimension: the frame posts `dimDraw` and the host adds the line to the fence
// (horizontal or vertical when the drag is within a few degrees of it). A click posts `dimPick`: the host puts
// the point at the editor's cursor when that is inside the fence, and otherwise does what a click on the
// figure did before (it selects the fence). The host side is editor/dim-edit.ts.
//
// A click also selects the figure, as a picture is selected in a word processor: a frame with eight handles. Dragging
// a handle resizes the figure (its shape kept), and on release the frame posts `dimResize` with the new width in CSS
// pixels; the host writes it as `width N` on the fence's image line. A click elsewhere, or Escape, unselects it.

/** ES5 for the preview frame, run where FRAME_ID is in scope. No "</script", no template placeholders. */
export const DIM_PICK_SCRIPT = String.raw`
(function() {
  var figs = document.querySelectorAll('.ck-dimfig');
  if (!figs.length || !window.matchMedia || !matchMedia('(hover:hover) and (pointer:fine)').matches) return;
  var css = '.ck-dimfig{cursor:crosshair}'
    + '.ck-dim-tip{position:absolute;z-index:3;pointer-events:none;font:11px/1.3 system-ui,sans-serif;color:#fff;background:rgba(20,20,20,.78);'
    + 'padding:2px 6px;border-radius:3px;white-space:nowrap;transform:translate(10px,10px);display:none}'
    + '.ck-dimfig:hover .ck-dim-tip{display:block}'
    + '.ck-dimfig.ck-dim-sel{outline:1px solid #1565c0}'
    + '.ck-dim-h{position:absolute;z-index:4;width:9px;height:9px;margin:-5px 0 0 -5px;box-sizing:border-box;'
    + 'background:#fff;border:1px solid #1565c0;display:none}'
    + '.ck-dim-sel>.ck-dim-h{display:block}'
    + '@media print{.ck-dim-tip,.ck-dim-ghost,.ck-dim-h{display:none!important}.ck-dimfig.ck-dim-sel{outline:none}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var NS = 'http://www.w3.org/2000/svg';
  var suppress = false;
  // The handles: where each sits (fractions of the width and height) and which way it pulls (x, y).
  var HANDLES = [['nw',0,0,-1,-1,'nwse'],['n',.5,0,0,-1,'ns'],['ne',1,0,1,-1,'nesw'],['e',1,.5,1,0,'ew'],
                 ['se',1,1,1,1,'nwse'],['s',.5,1,0,1,'ns'],['sw',0,1,-1,1,'nesw'],['w',0,.5,-1,0,'ew']];
  function unselect(except) {
    Array.prototype.forEach.call(document.querySelectorAll('.ck-dim-sel'), function(f) { if (f !== except) f.classList.remove('ck-dim-sel'); });
  }
  document.addEventListener('pointerdown', function(e) {
    var t = e.target;
    if (!(t && t.closest && t.closest('.ck-dim-sel'))) unselect(null);
  }, true);
  document.addEventListener('keydown', function(e) { if (e.key === 'Escape') unselect(null); });
  function say(m) { m.groupId = FRAME_ID; try { window.parent.postMessage(m, '*'); } catch (_e) {} }
  Array.prototype.forEach.call(figs, function(fig) {
    var svg = fig.querySelector('svg');
    var vb = svg && svg.viewBox && svg.viewBox.baseVal;
    if (!vb || !vb.width || !vb.height) return;
    var fence = parseInt(fig.getAttribute('data-source-line') || '', 10);
    if (isNaN(fence)) return;
    var tip = document.createElement('div'); tip.className = 'ck-dim-tip'; fig.appendChild(tip);
    var sizing = null;
    HANDLES.forEach(function(h) {
      var el = document.createElement('div');
      el.className = 'ck-dim-h ck-dim-h-' + h[0];
      el.style.left = (h[1] * 100) + '%'; el.style.top = (h[2] * 100) + '%'; el.style.cursor = h[5] + '-resize';
      el.addEventListener('pointerdown', function(e) {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        var r = fig.getBoundingClientRect();
        // CSS pixels per screen pixel: the preview may be zoomed.
        sizing = { h: h, x: e.clientX, y: e.clientY, w: r.width, k: r.width ? fig.offsetWidth / r.width : 1, width: fig.offsetWidth };
        try { el.setPointerCapture(e.pointerId); } catch (_e) {}
      });
      el.addEventListener('pointermove', function(e) {
        if (!sizing || sizing.h !== h) return;
        e.stopPropagation();
        var dx = (e.clientX - sizing.x) * h[3], dy = (e.clientY - sizing.y) * h[4] * vb.width / vb.height;
        // A corner follows the larger pull; a side follows its own.
        var d = h[3] && h[4] ? (Math.abs(dx) > Math.abs(dy) ? dx : dy) : (h[3] ? dx : dy);
        var w = Math.max(60, Math.round((sizing.w + d) * sizing.k));
        sizing.width = w;
        fig.style.width = w + 'px';
        var fr = fig.getBoundingClientRect();
        tip.style.left = (e.clientX - fr.left) + 'px'; tip.style.top = (e.clientY - fr.top) + 'px';
        tip.style.display = 'block'; tip.textContent = 'width ' + w;
      });
      function done(e, cancel) {
        if (!sizing || sizing.h !== h) return;
        e.stopPropagation();
        var w = sizing.width; sizing = null;
        tip.style.display = '';
        suppress = true; setTimeout(function() { suppress = false; }, 0);
        if (!cancel) say({ type: 'dimResize', fence: fence, width: w });
      }
      el.addEventListener('pointerup', function(e) { done(e, false); });
      el.addEventListener('pointercancel', function(e) { done(e, true); });
      fig.appendChild(el);
    });
    function at(e) {
      var r = fig.getBoundingClientRect();
      return { x: Math.round((e.clientX - r.left) / r.width * vb.width), y: Math.round((e.clientY - r.top) / r.height * vb.height), r: r };
    }
    function kind(a, b) {
      var d = Math.abs(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI);
      return d <= 8 || d >= 172 ? 'hdim' : Math.abs(d - 90) <= 8 ? 'vdim' : 'dim';
    }
    var start = null, ghost = null;
    fig.addEventListener('dragstart', function(e) { e.preventDefault(); });
    fig.addEventListener('pointermove', function(e) {
      var p = at(e);
      tip.style.left = (e.clientX - p.r.left) + 'px'; tip.style.top = (e.clientY - p.r.top) + 'px';
      if (!start) { tip.textContent = p.x + ',' + p.y + '  (drag: add a dimension, click: put x,y at the cursor)'; return; }
      var k = kind(start, p), x2 = k === 'vdim' ? start.x : p.x, y2 = k === 'hdim' ? start.y : p.y;
      tip.textContent = k + ' ' + start.x + ',' + start.y + ' ' + x2 + ',' + y2;
      if (!ghost) {
        ghost = document.createElementNS(NS, 'line'); ghost.setAttribute('class', 'ck-dim-ghost');
        ghost.setAttribute('stroke', '#1565c0'); ghost.setAttribute('stroke-dasharray', '6 4');
        ghost.setAttribute('stroke-width', String(Math.max(1, Math.max(vb.width, vb.height) / 400)));
        svg.appendChild(ghost);
      }
      ghost.setAttribute('x1', start.x); ghost.setAttribute('y1', start.y); ghost.setAttribute('x2', x2); ghost.setAttribute('y2', y2);
    });
    fig.addEventListener('pointerdown', function(e) {
      if (e.button !== 0 || e.pointerType !== 'mouse') return;
      e.preventDefault();
      start = at(e); start.cx = e.clientX; start.cy = e.clientY;
      // The default (a picture drag) is stopped, and with it the focus a click gives the frame: Escape needs it.
      try { window.focus(); } catch (_e) {}
      try { fig.setPointerCapture(e.pointerId); } catch (_e) {}
    });
    function end(e, cancel) {
      if (!start) return;
      var s = start; start = null;
      if (ghost) { ghost.parentNode.removeChild(ghost); ghost = null; }
      if (cancel) return;
      var p = at(e);
      suppress = true; setTimeout(function() { suppress = false; }, 0);
      if (Math.abs(e.clientX - s.cx) + Math.abs(e.clientY - s.cy) > 6) {
        say({ type: 'dimDraw', fence: fence, kind: kind(s, p), x1: s.x, y1: s.y, x2: p.x, y2: p.y });
      } else {
        unselect(fig); fig.classList.add('ck-dim-sel');
        say({ type: 'dimPick', fence: fence, x: p.x, y: p.y, line: fence,
              rect: { left: p.r.left, top: p.r.top, width: p.r.width, height: p.r.height } });
      }
    }
    fig.addEventListener('pointerup', function(e) { end(e, false); });
    fig.addEventListener('pointercancel', function(e) { end(e, true); });
  });
  // The click that ends a pick or a drag is not also a click on the line (which would open its editor).
  window.addEventListener('click', function(e) {
    var t = e.target;
    if (suppress || (t && t.closest && t.closest('.ck-dimfig'))) { e.stopPropagation(); e.preventDefault(); }
  }, true);
})();
`;
