/*!
 * Auricle: a no-frills HTML5 audio player for Pinna Records.
 *
 * Markup:
 *   <div class="auricle">
 *     <audio src="track.mp3" controls preload="metadata"
 *            data-title="Title" data-composer="Composer" data-artist="Artist"
 *            data-art="cover.jpg"></audio>
 *     ...
 *   </div>
 *
 * data-composer is optional; if present, it's shown between title and artist.
 *
 * Without JavaScript the <audio> elements fall back to native controls.
 * No dependencies. Every .auricle on the page is set up on DOMContentLoaded.
 */
(function () {
  'use strict';

  var ICONS = {
    play:  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
    prev:  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="5" width="2.5" height="14" rx="1"/><path d="M19 6.14v11.72a1 1 0 0 1-1.52.85L9.3 13.07a1.25 1.25 0 0 1 0-2.14l8.18-5.64A1 1 0 0 1 19 6.14z"/></svg>',
    next:  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="16.5" y="5" width="2.5" height="14" rx="1"/><path d="M5 6.14v11.72a1 1 0 0 0 1.52.85l8.18-5.64a1.25 1.25 0 0 0 0-2.14L6.52 5.29A1 1 0 0 0 5 6.14z"/></svg>'
  };

  var SEEK_STEP = 5; // seconds, for arrow keys on the progress bar
  // Scrolling of titles too long for the bar:
  var MARQUEE_SPEED = 55; // pixels per second
  var MARQUEE_PAUSE = 1;  // seconds to hold still at the start of each pass

  function el(tag, className, attrs) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
      }
    }
    return node;
  }

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    seconds = Math.floor(seconds);
    var h = Math.floor(seconds / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    var s = seconds % 60;
    var ss = (s < 10 ? '0' : '') + s;
    if (h > 0) return h + ':' + (m < 10 ? '0' : '') + m + ':' + ss;
    return m + ':' + ss;
  }

  function artNode(src, className) {
    if (src) {
      return el('img', className, { src: src, alt: '', loading: 'lazy', decoding: 'async' });
    }
    return el('span', className + ' auricle-art-placeholder', { 'aria-hidden': 'true' });
  }

  // All players on the page, so starting one pauses the others.
  var players = [];

  function Player(root) {
    this.root = root;
    this.tracks = [];
    this.index = 0;
    this.started = false; // true once any track has been played
    this.seeking = false;

    var audios = Array.prototype.slice.call(root.querySelectorAll('audio'));
    if (!audios.length) return;

    for (var i = 0; i < audios.length; i++) {
      var audio = audios[i];
      audio.removeAttribute('controls');
      audio.removeAttribute('autoplay');
      if (!audio.getAttribute('preload') || audio.getAttribute('preload') === 'none') {
        audio.setAttribute('preload', 'metadata');
      }
      this.tracks.push({
        audio: audio,
        title: audio.getAttribute('data-title') || 'Untitled',
        composer: audio.getAttribute('data-composer') || '',
        artist: audio.getAttribute('data-artist') || '',
        art: audio.getAttribute('data-art') || ''
      });
    }

    this.build();
    this.bindAudio();
    this.select(0, false);
    root.classList.add('auricle-ready');
    players.push(this);
  }

  Player.prototype.build = function () {
    var self = this;
    var root = this.root;

    // ---- Now-playing bar ----
    var bar = el('div', 'auricle-bar');

    var now = el('div', 'auricle-now');
    this.nowArtWrap = el('div', 'auricle-now-art-wrap');
    var meta = el('div', 'auricle-now-meta');
    this.nowTitle = el('div', 'auricle-now-title');
    // The second copy of the title is shown only while scrolling, so that the
    // marquee can loop without a visible jump.
    this.nowTitleText = el('span', 'auricle-marquee-text');
    this.nowTitleCopy = el('span', 'auricle-marquee-copy', { 'aria-hidden': 'true' });
    this.marquee = el('span', 'auricle-marquee');
    this.marquee.appendChild(this.nowTitleText);
    this.marquee.appendChild(this.nowTitleCopy);
    this.nowTitle.appendChild(this.marquee);
    this.nowComposer = el('div', 'auricle-now-composer');
    this.nowArtist = el('div', 'auricle-now-artist');
    meta.appendChild(this.nowTitle);
    meta.appendChild(this.nowComposer);
    meta.appendChild(this.nowArtist);
    now.appendChild(this.nowArtWrap);
    now.appendChild(meta);

    var controls = el('div', 'auricle-controls');
    this.prevBtn = el('button', 'auricle-btn auricle-prev', { type: 'button', 'aria-label': 'Previous track' });
    this.prevBtn.innerHTML = ICONS.prev;
    this.playBtn = el('button', 'auricle-btn auricle-play', { type: 'button', 'aria-label': 'Play' });
    this.playBtn.innerHTML = ICONS.play;
    this.nextBtn = el('button', 'auricle-btn auricle-next', { type: 'button', 'aria-label': 'Next track' });
    this.nextBtn.innerHTML = ICONS.next;
    controls.appendChild(this.prevBtn);
    controls.appendChild(this.playBtn);
    controls.appendChild(this.nextBtn);

    var top = el('div', 'auricle-bar-top');
    top.appendChild(now);
    top.appendChild(controls);
    bar.appendChild(top);

    // Progress row: hidden until something has played.
    this.progressRow = el('div', 'auricle-progress-row');
    this.progressRow.hidden = true;
    this.elapsed = el('span', 'auricle-time auricle-elapsed', { 'aria-hidden': 'true' });
    this.elapsed.textContent = '0:00';
    this.slider = el('div', 'auricle-progress', {
      role: 'slider',
      tabindex: '0',
      'aria-label': 'Seek',
      'aria-valuemin': '0',
      'aria-valuemax': '0',
      'aria-valuenow': '0',
      'aria-valuetext': '0:00'
    });
    this.buffered = el('div', 'auricle-progress-buffered');
    this.fill = el('div', 'auricle-progress-fill');
    this.slider.appendChild(this.buffered);
    this.slider.appendChild(this.fill);
    this.total = el('span', 'auricle-time auricle-total', { 'aria-hidden': 'true' });
    this.total.textContent = '0:00';
    this.progressRow.appendChild(this.elapsed);
    this.progressRow.appendChild(this.slider);
    this.progressRow.appendChild(this.total);
    bar.appendChild(this.progressRow);

    // ---- Track list ----
    this.list = el('ol', 'auricle-list', { 'aria-label': 'Tracks' });
    this.tracks.forEach(function (track, i) {
      var li = el('li', 'auricle-item');
      var btn = el('button', 'auricle-track', { type: 'button' });
      btn.appendChild(artNode(track.art, 'auricle-track-art'));
      var info = el('span', 'auricle-track-info');
      var t = el('span', 'auricle-track-title');
      t.textContent = track.title;
      var c = el('span', 'auricle-track-composer');
      c.textContent = track.composer;
      var a = el('span', 'auricle-track-artist');
      a.textContent = track.artist;
      info.appendChild(t);
      info.appendChild(c);
      info.appendChild(a);
      btn.appendChild(info);
      var d = el('span', 'auricle-track-duration');
      btn.appendChild(d);
      btn.setAttribute('aria-label', track.composer ? self.describe(track) : track.title + (track.artist ? ', ' + track.artist : ''));
      btn.addEventListener('click', function () { self.onTrackClick(i); });
      li.appendChild(btn);
      self.list.appendChild(li);
      track.item = li;
      track.button = btn;
      track.durationEl = d;
    });

    // Live region announcing track changes for screen readers.
    this.status = el('div', 'auricle-sr-only', { 'aria-live': 'polite' });

    root.appendChild(bar);
    root.appendChild(this.list);
    root.appendChild(this.status);
    root.setAttribute('role', 'region');
    if (!root.getAttribute('aria-label')) root.setAttribute('aria-label', 'Music player');

    // ---- Control events ----
    this.playBtn.addEventListener('click', function () { self.toggle(); });
    this.prevBtn.addEventListener('click', function () { self.step(-1); });
    this.nextBtn.addEventListener('click', function () { self.step(1); });
    this.bindSlider();

    // Whether the title fits can change with the bar's width or a late web font.
    var update = function () { self.updateMarquee(); };
    if (typeof ResizeObserver === 'function') new ResizeObserver(update).observe(this.nowTitle);
    else window.addEventListener('resize', update);
    if (document.fonts && document.fonts.addEventListener) {
      document.fonts.addEventListener('loadingdone', update);
    }
  };

  Player.prototype.bindAudio = function () {
    var self = this;
    this.tracks.forEach(function (track, i) {
      var audio = track.audio;
      var isCurrent = function () { return i === self.index; };

      var showDuration = function () {
        if (isFinite(audio.duration)) track.durationEl.textContent = formatTime(audio.duration);
        if (isCurrent()) self.updateProgress();
      };
      audio.addEventListener('loadedmetadata', showDuration);
      audio.addEventListener('durationchange', showDuration);
      if (audio.readyState >= 1) showDuration();

      audio.addEventListener('timeupdate', function () { if (isCurrent()) self.updateProgress(); });
      audio.addEventListener('progress', function () { if (isCurrent()) self.updateBuffered(); });
      audio.addEventListener('play', function () {
        if (!isCurrent()) return;
        players.forEach(function (p) { if (p !== self) p.pause(); });
        self.started = true;
        self.render();
      });
      audio.addEventListener('pause', function () { if (isCurrent()) self.render(); });
      audio.addEventListener('ended', function () {
        if (!isCurrent()) return;
        if (self.index < self.tracks.length - 1) {
          self.select(self.index + 1, true);
        } else {
          audio.currentTime = 0;
          self.render();
        }
      });
      audio.addEventListener('error', function () {
        track.item.classList.add('is-error');
        track.durationEl.textContent = 'unavailable';
        if (isCurrent()) self.render();
      });
    });
  };

  Player.prototype.bindSlider = function () {
    var self = this;
    var slider = this.slider;

    var seekToEvent = function (e) {
      var rect = slider.getBoundingClientRect();
      var ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      var audio = self.current().audio;
      if (isFinite(audio.duration)) {
        audio.currentTime = ratio * audio.duration;
        self.updateProgress();
      }
    };

    slider.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      self.seeking = true;
      slider.classList.add('is-seeking');
      if (slider.setPointerCapture) slider.setPointerCapture(e.pointerId);
      seekToEvent(e);
      e.preventDefault();
    });
    slider.addEventListener('pointermove', function (e) { if (self.seeking) seekToEvent(e); });
    var end = function () { self.seeking = false; slider.classList.remove('is-seeking'); };
    slider.addEventListener('pointerup', end);
    slider.addEventListener('pointercancel', end);

    slider.addEventListener('keydown', function (e) {
      var audio = self.current().audio;
      if (!isFinite(audio.duration)) return;
      var t = audio.currentTime;
      switch (e.key) {
        case 'ArrowLeft': case 'ArrowDown': t -= SEEK_STEP; break;
        case 'ArrowRight': case 'ArrowUp': t += SEEK_STEP; break;
        case 'PageDown': t -= SEEK_STEP * 6; break;
        case 'PageUp': t += SEEK_STEP * 6; break;
        case 'Home': t = 0; break;
        case 'End': t = audio.duration - 0.1; break;
        default: return;
      }
      e.preventDefault();
      audio.currentTime = Math.min(audio.duration, Math.max(0, t));
      self.updateProgress();
    });
  };

  Player.prototype.current = function () { return this.tracks[this.index]; };

  Player.prototype.isPlaying = function () {
    var a = this.current().audio;
    return !a.paused && !a.ended;
  };

  // Make track i current. If `play` is true, start it.
  Player.prototype.select = function (i, play) {
    if (i < 0 || i >= this.tracks.length) return;
    var prev = this.current();
    if (i !== this.index) {
      prev.audio.pause();
      try { prev.audio.currentTime = 0; } catch (e) { /* not seekable yet */ }
      this.index = i;
      this.status.textContent = this.started || play ? 'Now playing: ' + this.describe(this.current()) : '';
    }
    this.render();
    this.updateProgress();
    this.updateBuffered();
    if (play) this.play();
  };

  Player.prototype.describe = function (track) {
    if (track.composer) {
      return track.title + ', by ' + track.composer + (track.artist ? ', performed by ' + track.artist : '');
    }
    return track.title + (track.artist ? ' by ' + track.artist : '');
  };

  Player.prototype.play = function () {
    var p = this.current().audio.play();
    if (p && typeof p.catch === 'function') p.catch(function () { /* autoplay blocked or load error */ });
  };

  Player.prototype.pause = function () {
    this.current().audio.pause();
  };

  Player.prototype.toggle = function () {
    if (this.isPlaying()) this.pause(); else this.play();
  };

  // Prev/next keep the current play state.
  Player.prototype.step = function (delta) {
    this.select(this.index + delta, this.isPlaying());
  };

  Player.prototype.onTrackClick = function (i) {
    if (i === this.index) this.toggle();
    else this.select(i, true);
  };

  Player.prototype.render = function () {
    var track = this.current();
    var playing = this.isPlaying();
    var last = this.tracks.length - 1;

    this.setTitle(track.title);
    this.nowComposer.textContent = track.composer;
    this.nowArtist.textContent = track.artist;
    if (this.nowArtWrap.getAttribute('data-src') !== track.art) {
      this.nowArtWrap.innerHTML = '';
      this.nowArtWrap.appendChild(artNode(track.art, 'auricle-now-art'));
      this.nowArtWrap.setAttribute('data-src', track.art);
    }

    this.playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
    this.playBtn.setAttribute('aria-label', (playing ? 'Pause ' : 'Play ') + track.title);
    this.prevBtn.disabled = this.index === 0;
    this.nextBtn.disabled = this.index === last;

    this.progressRow.hidden = !this.started;
    this.root.classList.toggle('is-playing', playing);

    var self = this;
    this.tracks.forEach(function (t, i) {
      var isCur = i === self.index;
      t.item.classList.toggle('is-current', isCur);
      t.item.classList.toggle('is-playing', isCur && playing);
      if (isCur) t.button.setAttribute('aria-current', 'true');
      else t.button.removeAttribute('aria-current');
    });

    this.updateMediaSession(playing);
  };

  // Does nothing if the title is unchanged, so play/pause won't restart the marquee.
  Player.prototype.setTitle = function (title) {
    if (this.nowTitleText.textContent === title) return;
    this.nowTitle.classList.remove('is-scrolling');
    this.nowTitleText.textContent = title;
    this.nowTitleCopy.textContent = title;
    this.updateMarquee(); // measuring forces a reflow, so the animation starts afresh
  };

  // Scroll the now-playing title only if it's too long to fit.
  Player.prototype.updateMarquee = function () {
    var width = this.nowTitleText.getBoundingClientRect().width;
    var overflows = width > this.nowTitle.getBoundingClientRect().width + 0.5;
    if (overflows) {
      var gap = parseFloat(getComputedStyle(this.nowTitleCopy).paddingLeft) || 0;
      var duration = MARQUEE_PAUSE + (width + gap) / MARQUEE_SPEED;
      var hold = (MARQUEE_PAUSE / duration * 100).toFixed(3) + '%';
      this.marquee.style.animationDuration = duration.toFixed(3) + 's';
      // Browsers without linear() ignore this, and scroll without pausing.
      this.marquee.style.animationTimingFunction = 'linear(0 0%, 0 ' + hold + ', 1 100%)';
    }
    this.nowTitle.classList.toggle('is-scrolling', overflows);
  };

  Player.prototype.updateProgress = function () {
    var audio = this.current().audio;
    var dur = isFinite(audio.duration) ? audio.duration : 0;
    var cur = Math.min(audio.currentTime || 0, dur || Infinity);
    var pct = dur ? (cur / dur) * 100 : 0;
    this.fill.style.width = pct + '%';
    this.elapsed.textContent = formatTime(cur);
    this.total.textContent = formatTime(dur);
    this.slider.setAttribute('aria-valuemax', String(Math.floor(dur)));
    this.slider.setAttribute('aria-valuenow', String(Math.floor(cur)));
    this.slider.setAttribute('aria-valuetext', formatTime(cur) + ' of ' + formatTime(dur));
  };

  Player.prototype.updateBuffered = function () {
    var audio = this.current().audio;
    var dur = audio.duration;
    var end = 0;
    if (isFinite(dur) && dur > 0 && audio.buffered.length) {
      end = audio.buffered.end(audio.buffered.length - 1) / dur;
    }
    this.buffered.style.width = (end * 100) + '%';
  };

  // Lock-screen / media-key controls where supported.
  Player.prototype.updateMediaSession = function (playing) {
    if (!('mediaSession' in navigator) || !this.started) return;
    if (playing) activeSession = this;
    if (activeSession !== this) return;
    var track = this.current();
    var ms = navigator.mediaSession;
    try {
      if (typeof MediaMetadata === 'function') {
        ms.metadata = new MediaMetadata({
          // There's no composer field, so prefix the title, as is usual for classical music.
          title: (track.composer ? track.composer + ': ' : '') + track.title,
          artist: track.artist,
          artwork: track.art ? [{ src: new URL(track.art, document.baseURI).href }] : []
        });
      }
      ms.playbackState = playing ? 'playing' : 'paused';
      var self = this;
      var handlers = {
        play: function () { self.play(); },
        pause: function () { self.pause(); },
        previoustrack: this.index > 0 ? function () { self.step(-1); } : null,
        nexttrack: this.index < this.tracks.length - 1 ? function () { self.step(1); } : null,
        seekto: function (d) { if (d.seekTime != null) { track.audio.currentTime = d.seekTime; } }
      };
      for (var action in handlers) {
        try { ms.setActionHandler(action, handlers[action]); } catch (e) { /* unsupported action */ }
      }
    } catch (e) { /* Media Session not fully supported */ }
  };

  var activeSession = null;

  function init(scope) {
    var roots = (scope || document).querySelectorAll('.auricle:not(.auricle-ready)');
    for (var i = 0; i < roots.length; i++) new Player(roots[i]);
  }

  window.Auricle = { init: init };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { init(); });
  } else {
    init();
  }
})();
