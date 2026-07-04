const audio = document.querySelector("#audio");
const fileInput = document.querySelector("#fileInput");
const folderButton = document.querySelector("#folderButton");
const installButton = document.querySelector("#installButton");
const playButton = document.querySelector("#playButton");
const seekBar = document.querySelector("#seekBar");
const playlistEl = document.querySelector("#playlist");
const drawerList = document.querySelector("#drawerList");
const emptyState = document.querySelector("#emptyState");
const record = document.querySelector("#record");
const tonearm = document.querySelector("#tonearm");
const searchInput = document.querySelector("#searchInput");
const favoriteButton = document.querySelector("#favoriteButton");
const rememberToggle = document.querySelector("#rememberToggle");
const darkToggle = document.querySelector("#darkToggle");

const STORE_NAME = "receipt-player-store";
const HANDLE_KEY = "music-directory";
const audioExtensions = new Set(["mp3", "wav", "ogg", "m4a", "aac", "flac", "opus", "webm"]);

let tracks = [];
let currentIndex = -1;
let objectUrl = "";
let deferredInstallPrompt = null;
let isShuffle = false;
let repeatMode = false;
let favorites = new Set(JSON.parse(localStorage.getItem("favorites") || "[]"));
let audioContext = null;
let sourceNode = null;
let filters = [];

const $ = (selector) => document.querySelector(selector);

function formatTime(value) {
  if (!Number.isFinite(value)) return "00:00";
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function splitName(name) {
  const clean = name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
  const parts = clean.split(/\s+-\s+/);
  if (parts.length > 1) return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
  return { artist: "LOCAL FILE", title: clean || "UNKNOWN TRACK" };
}

function getFormat(name, type = "") {
  const fromName = name.includes(".") ? name.split(".").pop().toUpperCase() : "";
  return fromName || type.split("/").pop()?.toUpperCase() || "AUDIO";
}

function updateClock() {
  const now = new Date();
  $("#dateText").textContent = now.toLocaleDateString("en-GB");
  $("#timeText").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  $("#orderText").textContent = `#MP-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
}

function setTheme(theme) {
  document.body.classList.toggle("dark", theme === "dark");
  darkToggle.checked = theme === "dark";
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.classList.toggle("active", button.dataset.themeChoice === theme);
  });
  document.querySelector('meta[name="theme-color"]').setAttribute("content", theme === "dark" ? "#111111" : "#f5f2ea");
  localStorage.setItem("theme", theme);
}

function saveFavorites() {
  localStorage.setItem("favorites", JSON.stringify([...favorites]));
}

function renderTrackLists() {
  const query = searchInput.value.trim().toLowerCase();
  const visibleTracks = tracks
    .map((track, index) => ({ track, index }))
    .filter(({ track }) => `${track.title} ${track.artist} ${track.name}`.toLowerCase().includes(query));

  playlistEl.innerHTML = "";
  drawerList.innerHTML = "";

  visibleTracks.forEach(({ track, index }) => {
    const li = document.createElement("li");
    li.className = index === currentIndex ? "active" : "";
    li.innerHTML = `<span>${track.title}</span><small>${track.artist} · ${track.format}</small>`;
    li.addEventListener("click", () => playTrack(index));
    playlistEl.appendChild(li);

    const drawerItem = document.createElement("div");
    drawerItem.className = "drawer-track";
    drawerItem.textContent = `${String(index + 1).padStart(2, "0")}  ${track.title}`;
    drawerItem.addEventListener("click", () => {
      playTrack(index);
      closeDrawer();
    });
    drawerList.appendChild(drawerItem);
  });

  emptyState.hidden = tracks.length > 0;
  $("#countText").textContent = String(tracks.length).padStart(5, "0");
}

function updateNowPlaying() {
  const track = tracks[currentIndex];
  const total = tracks.length;

  if (!track) {
    $("#trackTitle").textContent = "ADD YOUR MUSIC";
    $("#artistName").textContent = "Choose files or a folder";
    $("#albumText").textContent = "LOCAL LIBRARY";
    $("#trackText").textContent = `00 / ${String(total).padStart(2, "0")}`;
    $("#durationText").textContent = "00:00";
    $("#formatText").textContent = "AUDIO";
    $("#labelTitle").textContent = "NO TRACK";
    $("#labelArtist").textContent = "ADD MUSIC";
    return;
  }

  $("#trackTitle").textContent = track.title.toUpperCase();
  $("#artistName").textContent = track.artist.toUpperCase();
  $("#albumText").textContent = (track.folder || "LOCAL LIBRARY").toUpperCase();
  $("#trackText").textContent = `${String(currentIndex + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
  $("#durationText").textContent = formatTime(track.duration || audio.duration);
  $("#formatText").textContent = track.format;
  $("#labelTitle").textContent = track.title.toUpperCase();
  $("#labelArtist").textContent = track.artist.toUpperCase();
  favoriteButton.classList.toggle("active", favorites.has(track.id));
  favoriteButton.textContent = favorites.has(track.id) ? "♥" : "♡";
  updateMediaSession(track);
  renderTrackLists();
}

function setupAudioGraph() {
  if (audioContext) return;
  audioContext = new AudioContext();
  sourceNode = audioContext.createMediaElementSource(audio);
  filters = [
    { frequency: 80, type: "lowshelf" },
    { frequency: 220, type: "peaking" },
    { frequency: 1000, type: "peaking" },
    { frequency: 3600, type: "peaking" },
    { frequency: 10000, type: "highshelf" }
  ].map((config) => {
    const filter = audioContext.createBiquadFilter();
    filter.type = config.type;
    filter.frequency.value = config.frequency;
    filter.gain.value = 0;
    return filter;
  });

  sourceNode.connect(filters[0]);
  filters.forEach((filter, index) => filter.connect(filters[index + 1] || audioContext.destination));
}

async function getTrackFile(track) {
  if (track.file) return track.file;
  if (!track.handle) throw new Error("Track is no longer available.");
  return track.handle.getFile();
}

async function playTrack(index, autoPlay = true) {
  if (!tracks[index]) return;
  currentIndex = index;
  const track = tracks[index];
  const file = await getTrackFile(track);
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(file);
  audio.src = objectUrl;
  updateNowPlaying();
  if (autoPlay) {
    setupAudioGraph();
    await audioContext.resume();
    await audio.play();
  }
}

async function togglePlay() {
  if (!tracks.length) {
    fileInput.click();
    return;
  }
  if (currentIndex < 0) await playTrack(0, false);
  setupAudioGraph();
  await audioContext.resume();
  if (audio.paused) await audio.play();
  else audio.pause();
}

function nextTrack() {
  if (!tracks.length) return;
  const nextIndex = isShuffle ? Math.floor(Math.random() * tracks.length) : (currentIndex + 1) % tracks.length;
  playTrack(nextIndex);
}

function previousTrack() {
  if (!tracks.length) return;
  if (audio.currentTime > 4) {
    audio.currentTime = 0;
    return;
  }
  playTrack((currentIndex - 1 + tracks.length) % tracks.length);
}

function buildTrackFromFile(file, folder = "") {
  const { artist, title } = splitName(file.name);
  return {
    id: `${file.name}-${file.size}-${file.lastModified}`,
    file,
    name: file.name,
    title,
    artist,
    folder,
    duration: 0,
    format: getFormat(file.name, file.type)
  };
}

function buildTrackFromHandle(handle, folder = "") {
  const { artist, title } = splitName(handle.name);
  return {
    id: `handle-${folder}-${handle.name}`,
    handle,
    name: handle.name,
    title,
    artist,
    folder,
    duration: 0,
    format: getFormat(handle.name)
  };
}

function addFiles(fileList) {
  const incoming = [...fileList]
    .filter((file) => file.type.startsWith("audio/") || audioExtensions.has(getFormat(file.name).toLowerCase()))
    .map((file) => buildTrackFromFile(file, "SELECTED FILES"));
  const ids = new Set(tracks.map((track) => track.id));
  tracks = tracks.concat(incoming.filter((track) => !ids.has(track.id)));
  renderTrackLists();
  if (currentIndex < 0 && tracks.length) playTrack(0, false);
}

async function collectAudioHandles(directoryHandle, folder = directoryHandle.name) {
  const found = [];
  for await (const entry of directoryHandle.values()) {
    if (entry.kind === "file") {
      const ext = entry.name.includes(".") ? entry.name.split(".").pop().toLowerCase() : "";
      if (audioExtensions.has(ext)) found.push(buildTrackFromHandle(entry, folder));
    } else if (entry.kind === "directory") {
      found.push(...(await collectAudioHandles(entry, entry.name)));
    }
  }
  return found;
}

async function chooseFolder() {
  if (!("showDirectoryPicker" in window)) {
    fileInput.click();
    return;
  }
  const handle = await window.showDirectoryPicker({ mode: "read" });
  if (rememberToggle.checked) await saveDirectoryHandle(handle);
  tracks = await collectAudioHandles(handle);
  currentIndex = tracks.length ? 0 : -1;
  renderTrackLists();
  updateNowPlaying();
  if (tracks.length) await playTrack(0, false);
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(STORE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("handles");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveDirectoryHandle(handle) {
  const db = await openDb();
  const tx = db.transaction("handles", "readwrite");
  tx.objectStore("handles").put(handle, HANDLE_KEY);
}

async function getSavedDirectoryHandle() {
  const db = await openDb();
  return new Promise((resolve) => {
    const tx = db.transaction("handles", "readonly");
    const request = tx.objectStore("handles").get(HANDLE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function restoreSavedFolder() {
  if (!("showDirectoryPicker" in window)) return;
  const handle = await getSavedDirectoryHandle();
  if (!handle) return;
  const permission = await handle.queryPermission({ mode: "read" });
  if (permission !== "granted") return;
  tracks = await collectAudioHandles(handle);
  currentIndex = tracks.length ? 0 : -1;
  renderTrackLists();
  updateNowPlaying();
  if (tracks.length) await playTrack(0, false);
}

function updateMediaSession(track) {
  if (!("mediaSession" in navigator) || !track) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.folder || "Local Library"
  });
  navigator.mediaSession.setActionHandler("play", togglePlay);
  navigator.mediaSession.setActionHandler("pause", togglePlay);
  navigator.mediaSession.setActionHandler("previoustrack", previousTrack);
  navigator.mediaSession.setActionHandler("nexttrack", nextTrack);
}

function openDrawer() {
  $("#drawer").classList.add("open");
  $("#drawerBackdrop").classList.add("open");
}

function closeDrawer() {
  $("#drawer").classList.remove("open");
  $("#drawerBackdrop").classList.remove("open");
}

function wireEvents() {
  document.querySelectorAll("[data-theme-choice]").forEach((button) =>
    button.addEventListener("click", () => setTheme(button.dataset.themeChoice))
  );
  darkToggle.addEventListener("change", () => setTheme(darkToggle.checked ? "dark" : "light"));
  folderButton.addEventListener("click", chooseFolder);
  fileInput.addEventListener("change", (event) => addFiles(event.target.files));
  playButton.addEventListener("click", togglePlay);
  $("#nextButton").addEventListener("click", nextTrack);
  $("#prevButton").addEventListener("click", previousTrack);
  $("#shuffleButton").addEventListener("click", (event) => {
    isShuffle = !isShuffle;
    event.currentTarget.classList.toggle("active-mode", isShuffle);
  });
  $("#repeatButton").addEventListener("click", (event) => {
    repeatMode = !repeatMode;
    event.currentTarget.classList.toggle("active-mode", repeatMode);
  });
  favoriteButton.addEventListener("click", () => {
    const track = tracks[currentIndex];
    if (!track) return;
    if (favorites.has(track.id)) favorites.delete(track.id);
    else favorites.add(track.id);
    saveFavorites();
    updateNowPlaying();
  });
  searchInput.addEventListener("input", renderTrackLists);
  $("#searchButton").addEventListener("click", () => searchInput.focus());
  $("#menuButton").addEventListener("click", openDrawer);
  $("#closeDrawer").addEventListener("click", closeDrawer);
  $("#drawerBackdrop").addEventListener("click", closeDrawer);
  $("#refreshButton").addEventListener("click", restoreSavedFolder);
  $("#clearButton").addEventListener("click", () => {
    audio.pause();
    tracks = [];
    currentIndex = -1;
    renderTrackLists();
    updateNowPlaying();
  });

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab, .panel").forEach((el) => el.classList.remove("active"));
      tab.classList.add("active");
      $(`#${tab.dataset.panel}`).classList.add("active");
    });
  });

  document.querySelectorAll(".eq").forEach((input) => {
    input.addEventListener("input", () => {
      setupAudioGraph();
      filters[Number(input.dataset.band)].gain.value = Number(input.value);
    });
  });

  seekBar.addEventListener("input", () => {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = (Number(seekBar.value) / 1000) * audio.duration;
  });

  audio.addEventListener("play", () => {
    playButton.classList.remove("paused");
    playButton.setAttribute("aria-label", "Pause");
    record.classList.add("playing");
    tonearm.classList.add("active");
  });
  audio.addEventListener("pause", () => {
    playButton.classList.add("paused");
    playButton.setAttribute("aria-label", "Play");
    record.classList.remove("playing");
    tonearm.classList.remove("active");
  });
  audio.addEventListener("timeupdate", () => {
    $("#currentTimeText").textContent = formatTime(audio.currentTime);
    if (Number.isFinite(audio.duration)) seekBar.value = String(Math.floor((audio.currentTime / audio.duration) * 1000));
  });
  audio.addEventListener("loadedmetadata", () => {
    const track = tracks[currentIndex];
    if (track) track.duration = audio.duration;
    $("#totalTimeText").textContent = formatTime(audio.duration);
    $("#durationText").textContent = formatTime(audio.duration);
  });
  audio.addEventListener("ended", () => {
    if (repeatMode) {
      audio.currentTime = 0;
      audio.play();
    } else {
      nextTrack();
    }
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installButton.hidden = false;
  });
  installButton.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installButton.hidden = true;
  });
}

async function init() {
  updateClock();
  setInterval(updateClock, 30000);
  setTheme(localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  playButton.classList.add("paused");
  wireEvents();
  renderTrackLists();
  updateNowPlaying();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js");
  }

  await restoreSavedFolder();
}

init();
