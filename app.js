const STORAGE_KEY = "boe-boe:state:v1";
const KICK_STORAGE_KEY = "boe-boe:kickMinWidth";
const DEFAULT_KICK_MIN_WIDTH = 960;
const MAX_STREAMS = 12;
const MAX_RECONNECT_ATTEMPTS = 3;
const TWITCH_PLAYER_STAGGER_MS = 250;
const twitchPlayers = new Map();
const twitchQueue = [];
const reconnectTimers = new Map();
const reconnectAttempts = new Map();
let twitchQueueTimer = null;
let twitchApiPromise;

let KICK_MIN_WIDTH = loadKickMinWidth();

function loadKickMinWidth() {
  const stored = Number(localStorage.getItem(KICK_STORAGE_KEY));
  if (Number.isFinite(stored) && stored >= 400 && stored <= 1920) {
    return stored;
  }
  return DEFAULT_KICK_MIN_WIDTH;
}

function setKickMinWidth(w) {
  const val = Number(w);
  if (!Number.isFinite(val) || val < 400 || val > 1920) return;
  KICK_MIN_WIDTH = val;
  try {
    localStorage.setItem(KICK_STORAGE_KEY, String(val));
  } catch (error) {
    console.error("No se pudo guardar kickMinWidth en localStorage", error);
  }
  if (els.kickScaleSelect && els.kickScaleSelect.value !== String(val)) {
    els.kickScaleSelect.value = String(val);
  }
  scaleKickFrames();
}

window.setKickMinWidth = setKickMinWidth;

const state = loadState();

const els = {
  profileSelect: document.querySelector("#profileSelect"),
  kickScaleSelect: document.querySelector("#kickScaleSelect"),
  streamBoard: document.querySelector("#streamBoard"),
  chatFrame: document.querySelector("#chatFrame"),
  toast: document.querySelector("#toast"),
  composer: document.querySelector("#streamComposer"),
  toggleComposerBtn: document.querySelector("#toggleComposerBtn"),
  cancelComposerBtn: document.querySelector("#cancelComposerBtn"),
  addStreamForm: document.querySelector("#addStreamForm"),
  platformSelect: document.querySelector("#platformSelect"),
  channelInput: document.querySelector("#channelInput"),
  newProfileBtn: document.querySelector("#newProfileBtn"),
  saveProfileBtn: document.querySelector("#saveProfileBtn"),
  toggleChatBtn: document.querySelector("#toggleChatBtn"),
  globalChatToggle: document.querySelector("#globalChatToggle"),
  toggleFocusLayoutBtn: document.querySelector("#toggleFocusLayoutBtn"),
  chatPanel: document.querySelector("#chatPanel"),
  chatStreamSelect: document.querySelector("#chatStreamSelect"),
  chatResizer: document.querySelector("#chatResizer"),
  topbar: document.querySelector(".topbar"),
  toggleHeaderBtn: document.querySelector("#toggleHeaderBtn"),
  workspace: document.querySelector(".workspace"),
};

function makeId(prefix = "id") {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function loadTwitchApi() {
  if (window.Twitch?.Player) return Promise.resolve(window.Twitch);
  if (twitchApiPromise) return twitchApiPromise;

  twitchApiPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://player.twitch.tv/js/embed/v1.js";
    script.async = true;
    script.onload = () => {
      if (window.Twitch?.Player) {
        resolve(window.Twitch);
        return;
      }
      twitchApiPromise = null;
      script.remove();
      reject(new Error("La API de Twitch no está disponible."));
    };
    script.onerror = () => {
      twitchApiPromise = null;
      script.remove();
      reject(new Error("No se pudo cargar la API de Twitch."));
    };
    document.head.append(script);
  });

  return twitchApiPromise;
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(showToast.timeoutId);
  showToast.timeoutId = setTimeout(() => {
    els.toast.classList.remove("show");
  }, 2200);
}

function normalizeChannel(input) {
  const raw = String(input).trim().replace(/^@+/, "");
  if (!raw) return "";

  const candidate = /^https?:\/\//i.test(raw) ? raw : (raw.includes("/") ? `https://${raw}` : "");
  if (candidate) {
    try {
      const url = new URL(candidate);
      const host = url.hostname.replace(/^www\./i, "").toLowerCase();
      const isTwitch = host === "twitch.tv" || host.endsWith(".twitch.tv");
      const isKick = host === "kick.com" || host.endsWith(".kick.com");
      if (isTwitch || isKick) {
        const skip = new Set(["popout", "embed", "videos", "directory", "player"]);
        const channel = url.pathname.split("/").filter(Boolean).find((part) => !skip.has(part.toLowerCase()));
        if (channel) return channel.replace(/^@+/, "").split(/[?#]/)[0];
      }
    } catch (error) {
      console.error("No se pudo interpretar la URL del canal.", error);
    }
  }

  return raw
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/?#]/)[0]
    .trim();
}

function getParentDomain() {
  return window.location.hostname || "localhost";
}

function getTwitchParents() {
  const host = getParentDomain();
  const parents = [host];
  if (host === "127.0.0.1") parents.push("localhost");
  if (host === "localhost") parents.push("127.0.0.1");
  return [...new Set(parents)];
}

function buildTwitchParentQuery() {
  return getTwitchParents()
    .map((parent) => `parent=${encodeURIComponent(parent)}`)
    .join("&");
}

function buildPlayerUrl(platform, channel, muted = false) {
  const normalized = normalizeChannel(channel);

  if (platform === "twitch") {
    return `https://player.twitch.tv/?channel=${encodeURIComponent(normalized)}&${buildTwitchParentQuery()}&autoplay=true&muted=${muted ? "true" : "false"}`;
  }

  return `https://player.kick.com/${encodeURIComponent(normalized)}?autoplay=true&muted=${muted ? "true" : "false"}`;
}

function normalizeVolume(value, fallback = 0.8) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}

function buildChatUrl(platform, channel) {
  const normalized = normalizeChannel(channel);

  if (platform === "twitch") {
    return `https://www.twitch.tv/embed/${encodeURIComponent(normalized)}/chat?${buildTwitchParentQuery()}&darkpopout`;
  }

  return `https://kick.com/popout/${encodeURIComponent(normalized)}/chat`;
}

function ensureDefaultState() {
  const defaultProfile = {
    id: "default",
    name: "Predeterminado",
    layout: "grid",
    selectedId: "",
    chatSelectedId: "",
    streams: [],
    chatVisible: true,
    headerVisible: true,
  };

  state.version = 2;
  state.activeProfileId = defaultProfile.id;
  state.profiles = [defaultProfile];
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fallback = { version: 1, activeProfileId: "default", profiles: [] };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
      return fallback;
    }

    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.profiles)) {
      throw new Error("Estado inválido");
    }

    if ((parsed.version || 1) < 2) {
      parsed.profiles.forEach((profile) => {
        if (profile.layout === "focus") profile.layout = "grid";
      });
      parsed.version = 2;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
    }

    return parsed;
  } catch (error) {
    console.error("No se pudo cargar el estado guardado.", error);
    const fallback = { version: 1, activeProfileId: "default", profiles: [] };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
    } catch (storageError) {
      console.error("No se pudo restablecer el estado guardado.", storageError);
    }
    return fallback;
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("No se pudo guardar el estado.", error);
    showToast("No se pudo guardar el perfil.");
  }
}

function saveStateSoon() {
  clearTimeout(saveStateSoon.timeoutId);
  saveStateSoon.timeoutId = setTimeout(saveState, 180);
}

function getActiveProfile() {
  return state.profiles.find((profile) => profile.id === state.activeProfileId) || state.profiles[0];
}

function setActiveProfile(profileId) {
  if (!profileId) return;
  state.activeProfileId = profileId;
  saveState();
  render();
}

function createProfile(name = "Perfil nuevo") {
  const profile = {
    id: makeId("profile"),
    name,
    layout: "grid",
    selectedId: "",
    chatSelectedId: "",
    streams: [],
    chatVisible: true,
    headerVisible: true,
  };

  state.profiles.push(profile);
  state.activeProfileId = profile.id;
  saveState();
  render();
  return profile;
}

function ensureValidProfileSet() {
  if (!state.profiles.length) {
    ensureDefaultState();
  }

  let selectedProfile = getActiveProfile();
  if (!selectedProfile) {
    state.activeProfileId = state.profiles[0].id;
    selectedProfile = state.profiles[0];
  }

  selectedProfile.streams = Array.isArray(selectedProfile.streams)
    ? selectedProfile.streams.filter((stream) => stream && typeof stream === "object")
    : [];

  selectedProfile.streams.forEach((stream) => {
    stream.volume = normalizeVolume(stream.volume);
    stream.muted = stream.muted === undefined ? true : Boolean(stream.muted);
  });

  if (!selectedProfile.streams.some((stream) => stream.id === selectedProfile.selectedId)) {
    selectedProfile.selectedId = selectedProfile.streams[0]?.id || "";
  }

  if (!selectedProfile.streams.some((stream) => stream.id === selectedProfile.chatSelectedId)) {
    selectedProfile.chatSelectedId = selectedProfile.selectedId;
  }
}

function getSelectedStream() {
  const profile = getActiveProfile();
  if (!profile) return null;
  return profile.streams.find((stream) => stream.id === profile.selectedId) || profile.streams[0] || null;
}

function addStream(platform, channel) {
  const profile = getActiveProfile();
  const normalized = normalizeChannel(channel);

  if (!normalized) {
    showToast("Introduce un canal válido.");
    return;
  }

  if (profile.streams.length >= MAX_STREAMS) {
    showToast(`Máximo ${MAX_STREAMS} streams activos.`);
    return;
  }

  const stream = {
    id: makeId("stream"),
    platform,
    channel: normalized,
    muted: true,
    volume: 0.8,
  };

  profile.streams.push(stream);
  profile.selectedId = stream.id;
  // El chat sigue al stream recién añadido para que la tarjeta activa y el
  // chat no queden apuntando a canales distintos.
  profile.chatSelectedId = stream.id;
  saveState();
  render();
  showToast(`Canal ${normalized} añadido.`);
}

function removeStream(streamId) {
  if (reconnectTimers.has(streamId)) {
    clearTimeout(reconnectTimers.get(streamId));
    reconnectTimers.delete(streamId);
  }
  reconnectAttempts.delete(streamId);

  const queueIndex = twitchQueue.findIndex((s) => s.id === streamId);
  if (queueIndex !== -1) {
    twitchQueue.splice(queueIndex, 1);
  }

  const player = twitchPlayers.get(streamId);
  if (player && typeof player.destroy === "function") {
    try {
      player.destroy();
    } catch (e) {
      console.warn("Error al destruir reproductor de Twitch", e);
    }
  }
  twitchPlayers.delete(streamId);

  const profile = getActiveProfile();
  profile.streams = profile.streams.filter((stream) => stream.id !== streamId);

  if (!profile.streams.length) {
    profile.selectedId = "";
  } else if (!profile.streams.some((stream) => stream.id === profile.selectedId)) {
    profile.selectedId = profile.streams[0].id;
  }

  saveState();
  render();
}

function getStreamFrame(streamId) {
  return document.querySelector(`.stream-card[data-stream-id="${streamId}"] .stream-frame`);
}

function reloadStream(streamId, isRetry = false) {
  const profile = getActiveProfile();
  const stream = profile?.streams.find((item) => item.id === streamId);
  if (!stream) return;

  const currentAttempts = reconnectAttempts.get(streamId) || 0;
  if (isRetry && currentAttempts >= MAX_RECONNECT_ATTEMPTS) {
    showToast(`No se pudo reconectar el stream ${stream.channel}.`);
    reconnectAttempts.delete(streamId);
    return;
  }

  if (isRetry) {
    reconnectAttempts.set(streamId, currentAttempts + 1);
  } else {
    reconnectAttempts.delete(streamId);
  }

  const frame = getStreamFrame(streamId);
  if (!frame) return;

  if (stream.platform === "twitch") {
    const player = twitchPlayers.get(streamId);
    if (player && typeof player.destroy === "function") {
      try {
        player.destroy();
      } catch (e) {
        console.warn("Fallo al destruir player", e);
      }
    }
    twitchPlayers.delete(streamId);
    frame.replaceChildren();
    renderTwitchPlayers(profile);
  } else {
    const reloadedFrame = frame.cloneNode(true);
    reloadedFrame.src = buildPlayerUrl(stream.platform, stream.channel, stream.muted);
    frame.replaceWith(reloadedFrame);
    scaleKickFrames();
  }
}

function scheduleStreamReconnect(streamId) {
  if (reconnectTimers.has(streamId)) return;
  const attempts = reconnectAttempts.get(streamId) || 0;
  if (attempts >= MAX_RECONNECT_ATTEMPTS) return;

  const backoffMs = Math.min(1000 * Math.pow(2, attempts), 8000);
  const timerId = window.setTimeout(() => {
    reconnectTimers.delete(streamId);
    reloadStream(streamId, true);
  }, backoffMs);

  reconnectTimers.set(streamId, timerId);
}

function setSelectedStream(streamId) {
  const profile = getActiveProfile();
  if (!profile || profile.selectedId === streamId) return;

  profile.selectedId = streamId;
  // El chat sigue al stream activo; el desplegable permite separarlo después.
  profile.chatSelectedId = streamId;
  saveState();

  if (profile.layout === "focus") {
    renderStreams();
  } else {
    els.streamBoard.querySelectorAll(".stream-card").forEach((card) => {
      card.classList.toggle("active", card.dataset.streamId === streamId);
    });
  }

  renderChatSelection();
  renderChat();
}

function toggleMute(streamId) {
  const profile = getActiveProfile();
  const stream = profile.streams.find((item) => item.id === streamId);
  if (!stream || stream.platform !== "twitch") return;

  stream.muted = !stream.muted;
  saveState();

  const card = document.querySelector(`.stream-card[data-stream-id="${streamId}"]`);
  if (!card) return;

  const muteButton = card.querySelector('[data-action="mute"]');
  const volumePanel = card.querySelector(".stream-volume-panel");
  if (muteButton) {
    muteButton.textContent = stream.muted ? "🔇" : "🔊";
    muteButton.setAttribute("aria-label", stream.muted ? "Restaurar sonido" : "Silenciar");
    muteButton.setAttribute("aria-pressed", String(stream.muted));
  }
  if (volumePanel) {
    volumePanel.classList.toggle("is-muted", stream.muted);
  }

  const twitchPlayer = twitchPlayers.get(streamId);
  if (twitchPlayer) {
    twitchPlayer.setMuted(stream.muted);
  }
}

function changeVolume(streamId, volumeValue) {
  const profile = getActiveProfile();
  const stream = profile.streams.find((item) => item.id === streamId);
  if (!stream) return;

  stream.volume = normalizeVolume(volumeValue);
  const wasMuted = stream.muted;
  if (stream.volume > 0 && wasMuted) {
    stream.muted = false;
  } else if (stream.volume === 0 && !wasMuted) {
    stream.muted = true;
  }
  saveStateSoon();

  const card = document.querySelector(`.stream-card[data-stream-id="${streamId}"]`);
  const label = card?.querySelector(".stream-volume-value");
  if (label) {
    label.textContent = `${Math.round(stream.volume * 100)}%`;
  }
  const slider = card?.querySelector('[data-action="volume"]');
  if (slider) {
    slider.setAttribute("aria-valuetext", `${Math.round(stream.volume * 100)} por ciento`);
  }
  card?.querySelector(".stream-volume-panel")?.classList.toggle("is-muted", stream.muted);

  const muteButton = card?.querySelector('[data-action="mute"]');
  if (muteButton) {
    muteButton.textContent = stream.muted ? "🔇" : "🔊";
    muteButton.setAttribute("aria-label", stream.muted ? "Restaurar sonido" : "Silenciar");
    muteButton.setAttribute("aria-pressed", String(stream.muted));
  }

  const twitchPlayer = twitchPlayers.get(streamId);
  if (twitchPlayer) {
    if (wasMuted && !stream.muted) {
      twitchPlayer.setMuted(false);
    } else if (!wasMuted && stream.muted) {
      twitchPlayer.setMuted(true);
    }
    twitchPlayer.setVolume(stream.volume);
  }
}

function findTwitchMount(streamId) {
  const frame = getStreamFrame(streamId);
  return frame && frame.id ? frame : null;
}

function createTwitchPlayer(stream) {
  return loadTwitchApi().then((twitch) => {
    const profile = getActiveProfile();
    if (!profile?.streams.some((s) => s.id === stream.id)) return;

    const mount = findTwitchMount(stream.id);
    if (!mount || twitchPlayers.has(stream.id)) return;

    const player = new twitch.Player(mount.id, {
      channel: stream.channel,
      width: "100%",
      height: "100%",
      parent: getTwitchParents(),
      autoplay: true,
      muted: Boolean(stream.muted),
    });

    player.addEventListener(twitch.Player.READY, () => {
      player.setVolume(normalizeVolume(stream.volume));
      player.setMuted(Boolean(stream.muted));
      reconnectAttempts.delete(stream.id);
    });

    twitchPlayers.set(stream.id, player);
  });
}

function flushTwitchQueue() {
  twitchQueueTimer = null;
  const stream = twitchQueue.shift();

  if (stream) {
    createTwitchPlayer(stream).catch((error) => {
      console.error(error);
      twitchApiPromise = null;
      showToast("No se pudo cargar el reproductor de Twitch.");
      scheduleStreamReconnect(stream.id);
    });
  }

  if (twitchQueue.length) {
    twitchQueueTimer = window.setTimeout(flushTwitchQueue, TWITCH_PLAYER_STAGGER_MS);
  }
}

function renderTwitchPlayers(profile) {
  const streamIds = new Set(profile.streams.map((stream) => stream.id));
  twitchPlayers.forEach((player, streamId) => {
    if (streamIds.has(streamId)) return;
    if (typeof player.destroy === "function") {
      try {
        player.destroy();
      } catch (e) {
        console.warn("Error al destruir instancia de player", e);
      }
    }
    twitchPlayers.delete(streamId);
  });

  for (let index = twitchQueue.length - 1; index >= 0; index -= 1) {
    if (!streamIds.has(twitchQueue[index].id)) twitchQueue.splice(index, 1);
  }

  profile.streams
    .filter((stream) => stream.platform === "twitch")
    .forEach((stream) => {
      if (twitchPlayers.has(stream.id)) return;
      if (twitchQueue.some((queued) => queued.id === stream.id)) return;
      if (!findTwitchMount(stream.id)) return;
      twitchQueue.push(stream);
    });

  if (!twitchQueue.length || twitchQueueTimer) return;

  twitchQueueTimer = window.setTimeout(flushTwitchQueue, TWITCH_PLAYER_STAGGER_MS);
}

function toggleFocusLayout() {
  const profile = getActiveProfile();
  if (!profile) return;

  profile.layout = profile.layout === "focus" ? "grid" : "focus";
  saveState();
  render();
}

function toggleHeader() {
  const profile = getActiveProfile();
  if (!profile) return;

  profile.headerVisible = profile.headerVisible === false;
  saveState();
  renderHeaderState();
}

function toggleComposer(forceState = null) {
  const shouldShow = forceState ?? els.composer.classList.contains("hidden");
  els.composer.classList.toggle("hidden", !shouldShow);
  if (!shouldShow) return;

  els.channelInput.focus();
}

function renderProfileSelector() {
  const profile = getActiveProfile();
  els.profileSelect.innerHTML = state.profiles
    .map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === state.activeProfileId ? "selected" : ""}>${escapeHtml(item.name)}</option>`)
    .join("");

  if (!profile) return;
  els.profileSelect.value = profile.id;
}

function renderStreams() {
  const profile = getActiveProfile();
  if (!profile) return;

  const isFocusLayout = profile.layout === "focus";
  els.streamBoard.className = `stream-board layout-${isFocusLayout ? "focus" : "grid"} ${profile.streams.length === 1 ? "is-single" : ""}`;

  if (!profile.streams.length) {
    els.streamBoard.innerHTML = `
      <div class="empty-add">
        <button type="button" class="empty-add-btn" data-action="empty-add" aria-label="Añadir stream" title="Añadir stream">
          <span class="empty-add-inner">
            <span class="empty-add-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <path d="M12 5.5v13M5.5 12h13" />
              </svg>
            </span>
            <span class="empty-add-title">Añadir stream</span>
            <span class="empty-add-hint">Twitch o Kick</span>
          </span>
        </button>
      </div>
    `;
    renderTwitchPlayers(profile);
    fitBoard();
    scaleKickFrames();
    return;
  }

  els.streamBoard.querySelector(".empty-add")?.remove();

  const orderedStreams = profile.streams;

  const existingCards = new Map(
    [...els.streamBoard.querySelectorAll(".stream-card")].map((card) => [
      card.dataset.streamId,
      card,
    ]),
  );

  const template = document.createElement("template");
  template.innerHTML = orderedStreams
    .map((stream) => {
      const isActive = stream.id === profile.selectedId;
      const isPrimary = isFocusLayout && isActive && profile.streams.length > 1;
      const volume = normalizeVolume(stream.volume);
      const streamUrl = buildPlayerUrl(stream.platform, stream.channel, stream.muted);
      const volumeLabel = Math.round(volume * 100);
      const safeChannel = escapeHtml(stream.channel);
      const safePlatform = escapeHtml(stream.platform);
      const volumeControl = `
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value="${volume}"
              aria-label="Volumen ${safeChannel}"
              aria-valuetext="${volumeLabel} por ciento"
              data-action="volume"
              data-stream-id="${stream.id}"
            />
            <span class="stream-volume-value">${volumeLabel}%</span>
          `;
      const muteAction = stream.platform === "twitch"
        ? `<button class="icon-btn" type="button" data-action="mute" data-stream-id="${escapeHtml(stream.id)}" aria-label="${stream.muted ? "Restaurar sonido" : "Silenciar"}" aria-pressed="${Boolean(stream.muted)}">${stream.muted ? "🔇" : "🔊"}</button>`
        : "";
      const volumeFooter = stream.platform === "twitch"
        ? `<div class="stream-footer"><div class="stream-volume-panel ${stream.muted ? "is-muted" : ""}">${volumeControl}</div></div>`
        : "";
      const focusAction = isFocusLayout && !isActive
        ? `<button class="icon-btn" type="button" data-action="focus" data-stream-id="${escapeHtml(stream.id)}" aria-label="Mostrar ${safeChannel} como stream principal">▣</button>`
        : "";

      return `
        <article class="stream-card ${isActive ? "active" : ""} ${isPrimary ? "is-primary" : ""}" data-stream-id="${escapeHtml(stream.id)}">
          <div class="stream-header">
            <div class="stream-meta">
              <span class="stream-status"></span>
              <strong>${safePlatform}</strong>
              <span>• ${safeChannel}</span>
            </div>
            <div class="stream-actions">
              ${focusAction}
              ${muteAction}
              <button class="icon-btn" type="button" data-action="reload" data-stream-id="${escapeHtml(stream.id)}" aria-label="Recargar stream ${safeChannel}" title="Recargar stream">↻</button>
              <button class="icon-btn danger" type="button" data-action="remove" data-stream-id="${escapeHtml(stream.id)}" aria-label="Quitar stream ${safeChannel}" title="Quitar stream">✕</button>
            </div>
          </div>
          ${stream.platform === "twitch"
            ? `<div id="twitch-player-${escapeHtml(stream.id)}" class="stream-frame" title="Twitch - ${safeChannel}"></div>`
            : `<iframe class="stream-frame" src="${streamUrl}" title="Kick - ${safeChannel}" loading="lazy" scrolling="no" allow="autoplay; fullscreen"></iframe>`}
          ${volumeFooter}
        </article>
      `;
    })
    .join("");

  const nextCards = [...template.content.children];
  const nextIds = new Set(nextCards.map((card) => card.dataset.streamId));

  existingCards.forEach((existingCard, streamId) => {
    if (!nextIds.has(streamId)) {
      existingCard.remove();
    }
  });

  nextCards.forEach((nextCard, index) => {
    const existingCard = existingCards.get(nextCard.dataset.streamId);
    if (!existingCard) {
      const previousCard = els.streamBoard.children[index - 1];
      els.streamBoard.insertBefore(nextCard, previousCard?.nextSibling || null);
      return;
    }

    existingCard.className = nextCard.className;

    const currentHeader = existingCard.querySelector(".stream-header");
    const nextHeader = nextCard.querySelector(".stream-header");
    if (currentHeader && nextHeader && currentHeader.innerHTML !== nextHeader.innerHTML) {
      currentHeader.replaceWith(nextHeader);
    }

    const currentFooter = existingCard.querySelector(".stream-footer");
    const nextFooter = nextCard.querySelector(".stream-footer");
    if (currentFooter && nextFooter && currentFooter.innerHTML !== nextFooter.innerHTML) {
      currentFooter.replaceWith(nextFooter);
    } else if (!currentFooter && nextFooter) {
      existingCard.append(nextFooter);
    } else if (currentFooter && !nextFooter) {
      currentFooter.remove();
    }

    if (els.streamBoard.children[index] !== existingCard) {
      els.streamBoard.insertBefore(existingCard, els.streamBoard.children[index] || null);
    }
  });

  renderTwitchPlayers(profile);
  fitBoard();
  scaleKickFrames();
}

const GAP = 4;

function fitBoard() {
  const board = els.streamBoard;
  const wrap = board.parentElement;
  const profile = getActiveProfile();
  const n = profile?.streams.length || 0;
  const vars = ["--tile-w", "--board-w", "--sec-cols", "--sec-rows", "--sec-w", "--pri-w"];

  if (!n || window.matchMedia("(max-width: 980px)").matches) {
    vars.forEach((v) => board.style.removeProperty(v));
    return;
  }

  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  if (!W || !H) return;

  const focus = profile.layout === "focus" && n > 1;
  vars.forEach((v) => board.style.removeProperty(v));

  if (!focus) {
    let best = { cols: 1, w: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const w = Math.min(
        (W - GAP * (cols - 1)) / cols,
        ((H - GAP * (rows - 1)) / rows) * (16 / 9)
      );
      if (w > best.w) best = { cols, w };
    }
    const w = Math.floor(best.w);
    board.style.setProperty("--tile-w", `${w}px`);
    board.style.setProperty("--board-w", `${best.cols * w + GAP * (best.cols - 1)}px`);
    return;
  }

  // Modo principal: 1 grande a la izquierda + secundarios en sc columnas a la derecha
  const m = n - 1;
  let best = null;
  for (let sc = 1; sc <= m; sc++) {
    const sr = Math.ceil(m / sc);
    const sH = ((H - GAP * (sr - 1)) / sr) * (16 / 9);
    const p0 = Math.min(H * (16 / 9), W * 0.6);
    const s = Math.min(sH, (W - p0 - GAP * sc) / sc);
    const p = Math.min(H * (16 / 9), W - sc * s - GAP * sc);
    if (s <= 0 || p <= 0) continue;
    const score = p * p + m * s * s;
    if (!best || score > best.score) best = { sc, sr, s, p, score };
  }
  if (!best) return;
  board.style.setProperty("--sec-cols", best.sc);
  board.style.setProperty("--sec-rows", best.sr);
  board.style.setProperty("--sec-w", `${Math.floor(best.s)}px`);
  board.style.setProperty("--pri-w", `${Math.floor(best.p)}px`);
}

function scaleKickFrame(container, frame) {
  const w = container.clientWidth;
  const h = container.clientHeight;
  if (!w || !h || !frame) return;

  const virtualHeight = (KICK_MIN_WIDTH * 9) / 16;
  const s = Math.min(1, Math.min(w / KICK_MIN_WIDTH, h / virtualHeight));

  if (s >= 1) {
    frame.style.cssText = "";
    return;
  }
  frame.style.width = `${KICK_MIN_WIDTH}px`;
  frame.style.height = `${virtualHeight}px`;
  frame.style.transformOrigin = "0 0";
  frame.style.transform = `scale(${s})`;
}

function scaleKickFrames() {
  els.streamBoard.querySelectorAll(".stream-card").forEach((card) => {
    scaleKickFrame(card, card.querySelector("iframe.stream-frame"));
  });
}

function renderChatSelection() {
  const profile = getActiveProfile();
  if (!profile) return;

  const options = profile.streams
    .map((stream) => `<option value="${escapeHtml(stream.id)}" ${stream.id === (profile.chatSelectedId || profile.selectedId) ? "selected" : ""}>${escapeHtml(stream.platform)} • ${escapeHtml(stream.channel)}</option>`)
    .join("");

  els.chatStreamSelect.innerHTML = options || '<option value="">Sin streams</option>';
}

function renderChat() {
  const profile = getActiveProfile();
  const chatTargetId = profile?.chatSelectedId || profile?.selectedId || null;
  const selected = profile?.streams.find((stream) => stream.id === chatTargetId) || getSelectedStream();

  if (!selected) {
    // Un src vacío se resolvería contra la URL del documento y el iframe
    // acabaría cargando la propia app dentro del panel de chat.
    els.chatFrame.removeAttribute("src");
    return;
  }

  const chatUrl = buildChatUrl(selected.platform, selected.channel);
  if (els.chatFrame.src !== chatUrl) {
    els.chatFrame.src = chatUrl;
  }
  if (profile) {
    profile.chatSelectedId = selected.id;
  }
}

function renderChatPanelState() {
  const profile = getActiveProfile();
  const isHidden = profile ? !profile.chatVisible : false;
  els.chatPanel.classList.toggle("hidden", isHidden);
  els.workspace.classList.toggle("chat-hidden", isHidden);

  const label = isHidden ? "Mostrar chat" : "Ocultar chat";
  if (els.toggleChatBtn) {
    els.toggleChatBtn.textContent = "👁";
    els.toggleChatBtn.setAttribute("aria-label", label);
    els.toggleChatBtn.title = label;
  }
  if (els.globalChatToggle) {
    els.globalChatToggle.textContent = "👁";
    els.globalChatToggle.setAttribute("aria-label", label);
    els.globalChatToggle.title = label;
  }
}

function renderLayoutToggle() {
  const isFocusLayout = getActiveProfile()?.layout === "focus";
  els.toggleFocusLayoutBtn.classList.toggle("active", isFocusLayout);
  els.toggleFocusLayoutBtn.setAttribute("aria-pressed", String(isFocusLayout));
  els.toggleFocusLayoutBtn.title = isFocusLayout ? "Volver a la cuadrícula" : "Ver un stream principal";
}

function renderHeaderState() {
  const headerVisible = getActiveProfile()?.headerVisible !== false;
  els.topbar.classList.toggle("hidden", !headerVisible);
  els.toggleHeaderBtn.textContent = headerVisible ? "⌃" : "⌄";
  els.toggleHeaderBtn.setAttribute("aria-label", headerVisible ? "Ocultar barra superior" : "Mostrar barra superior");
  els.toggleHeaderBtn.setAttribute("aria-pressed", String(!headerVisible));
  els.toggleHeaderBtn.title = headerVisible ? "Ocultar barra superior" : "Mostrar barra superior";
}

function render() {
  ensureValidProfileSet();
  renderProfileSelector();
  renderLayoutToggle();
  renderHeaderState();
  renderStreams();
  renderChatSelection();
  renderChat();
  renderChatPanelState();
}

function bindEvents() {
  els.profileSelect.addEventListener("change", (event) => {
    setActiveProfile(event.target.value);
  });

  if (els.kickScaleSelect) {
    els.kickScaleSelect.value = String(KICK_MIN_WIDTH);
    els.kickScaleSelect.addEventListener("change", (event) => {
      setKickMinWidth(event.target.value);
    });
  }

  els.toggleComposerBtn.addEventListener("click", () => toggleComposer());
  els.cancelComposerBtn.addEventListener("click", () => toggleComposer(false));

  els.addStreamForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const platform = els.platformSelect.value;
    const channel = els.channelInput.value;
    els.channelInput.value = "";
    addStream(platform, channel);
  });

  els.newProfileBtn.addEventListener("click", () => {
    const profileName = window.prompt("Nombre del nuevo perfil", `Perfil ${state.profiles.length + 1}`);
    if (profileName === null) return;
    createProfile(profileName.trim() || `Perfil ${state.profiles.length + 1}`);
  });

  els.saveProfileBtn.addEventListener("click", () => {
    saveState();
    showToast("Perfil guardado.");
  });

  const toggleChatVisibility = () => {
    const profile = getActiveProfile();
    if (!profile) return;
    profile.chatVisible = !profile.chatVisible;
    saveState();
    renderChatPanelState();
  };

  els.toggleChatBtn.addEventListener("click", toggleChatVisibility);
  els.globalChatToggle.addEventListener("click", toggleChatVisibility);
  els.toggleFocusLayoutBtn.addEventListener("click", toggleFocusLayout);

  els.chatStreamSelect.addEventListener("change", (event) => {
    const profile = getActiveProfile();
    if (!profile) return;
    profile.chatSelectedId = event.target.value;
    saveState();
    renderChat();
    renderChatSelection();
  });

  let resizing = false;
  let rafResizeId = null;

  const onMouseMove = (event) => {
    if (!resizing) return;
    if (rafResizeId) return;

    rafResizeId = window.requestAnimationFrame(() => {
      const newWidth = Math.min(Math.max(window.innerWidth - event.clientX - 46, 280), Math.min(640, window.innerWidth * 0.42));
      const width = `${newWidth}px`;
      document.documentElement.style.setProperty("--chat-panel-width", width);
      els.chatPanel.style.setProperty("--chat-panel-width", width);
      els.workspace.style.setProperty("--chat-panel-width", width);
      rafResizeId = null;
    });
  };

  const onMouseUp = () => {
    if (!resizing) return;
    resizing = false;
    document.body.style.pointerEvents = "";
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    if (rafResizeId) {
      window.cancelAnimationFrame(rafResizeId);
      rafResizeId = null;
    }
  };

  els.chatResizer.addEventListener("mousedown", (event) => {
    resizing = true;
    document.body.style.pointerEvents = "none";
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("mouseup", onMouseUp, { once: true });
    onMouseMove(event);
  });

  els.toggleHeaderBtn.addEventListener("click", toggleHeader);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!els.composer.classList.contains("hidden")) {
      toggleComposer(false);
    }
  });

  els.streamBoard.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    const card = event.target.closest(".stream-card");

    if (!target) {
      // En el layout de cuadrícula no hay botón de foco: al pulsar la tarjeta
      // se selecciona el stream para el chat y el resto de la interfaz.
      if (card) setSelectedStream(card.dataset.streamId);
      return;
    }

    const streamId = target.dataset.streamId;
    const action = target.dataset.action;

    if (action === "empty-add") toggleComposer(true);
    if (action === "focus") setSelectedStream(streamId);
    if (action === "mute") toggleMute(streamId);
    if (action === "reload") reloadStream(streamId);
    if (action === "remove") removeStream(streamId);
  });

  els.streamBoard.addEventListener("input", (event) => {
    const target = event.target.closest("[data-action='volume']");
    if (!target) return;
    changeVolume(target.dataset.streamId, target.value);
  });
}

function init() {
  if (!state.profiles.length) {
    ensureDefaultState();
    saveState();
  }

  bindEvents();

  let fitRaf = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(() => {
      fitBoard();
      scaleKickFrames();
    });
  }).observe(els.streamBoard.parentElement);

  render();
}

init();
