const { createApp, ref, reactive, computed, watch, onMounted, onUnmounted } = Vue;

// ================== Konstansok ==================
const STORAGE_KEY = 'workout-tracker-data';           // edzések (tömb – régi formátummal kompatibilis)
const SETTINGS_KEY = 'workout-tracker-settings';
const TEMPLATES_KEY = 'workout-tracker-templates';
const THEME_KEY = 'workout-tracker-theme';
const SYNC_KEY = 'workout-tracker-sync';                // GitHub-szinkron beállításai (a token is) – exportba nem kerül            // külön, hogy a <head> már betöltéskor olvassa
const DEFAULT_TAGS = ['Mell', 'Váll', 'Tricepsz', 'Bicepsz', 'Hát', 'Láb', 'Has', 'Kardió'];
const BACKUP_DAYS = 14;
const DAY = 86400000;

const generateId = () =>
  (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : Math.random().toString(36).substring(2, 11);

// ================== Dátum (helyi idő!) ==================
const pad = n => String(n).padStart(2, '0');
const toDateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => toDateStr(new Date());
const parseLocalDate = s => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
const isValidDateStr = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const num = v => {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const round1 = n => Math.round(n * 10) / 10;
const nameKey = s => String(s || '').trim().toLowerCase();

// ================== Normalizálás ==================
const normalizePart = p => ({
  id: (p && p.id) || generateId(),
  weight: p && p.weight != null ? p.weight : '',
  reps: p && p.reps != null ? p.reps : ''
});
const normalizeSet = set => {
  if (!set || typeof set !== 'object') return null;
  if (!Array.isArray(set.parts)) return { id: set.id || generateId(), parts: [normalizePart(set)] };
  const parts = set.parts.map(normalizePart);
  return { id: set.id || generateId(), parts: parts.length ? parts : [normalizePart({})] };
};
const normalizeExercises = list => Array.isArray(list)
  ? list.filter(e => e && typeof e === 'object').map(e => ({
      id: e.id || generateId(),
      name: String(e.name || 'Névtelen gyakorlat'),
      sets: Array.isArray(e.sets) ? e.sets.map(normalizeSet).filter(Boolean) : []
    }))
  : [];
const sortDesc = list => list.sort((a, b) => b.date.localeCompare(a.date));
const normalizeWorkouts = data => {
  if (!Array.isArray(data)) return [];
  return sortDesc(data
    .filter(w => w && typeof w === 'object' &&
      (isValidDateStr(w.date) || (Array.isArray(w.exercises) && w.exercises.length > 0)))
    .map(w => ({
      id: w.id || generateId(),
      date: isValidDateStr(w.date) ? w.date : todayStr(),
      tags: Array.isArray(w.tags) ? w.tags.filter(t => typeof t === 'string') : [],
      exercises: normalizeExercises(w.exercises)
    })));
};
const normalizeTemplates = data => Array.isArray(data)
  ? data.filter(t => t && typeof t === 'object').map(t => ({
      id: t.id || generateId(),
      name: String(t.name || 'Sablon'),
      tags: Array.isArray(t.tags) ? t.tags.filter(x => typeof x === 'string') : [],
      exercises: normalizeExercises(t.exercises)
    }))
  : [];

// Mentésfájl / GitHub-fájl értelmezése (régi: sima tömb; új: { workouts, templates, tags })
const parseBackup = raw => {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.workouts) ? raw.workouts : null);
  if (!list) return null;
  const obj = !Array.isArray(raw);
  return {
    workouts: normalizeWorkouts(list),
    templates: obj && Array.isArray(raw.templates) ? normalizeTemplates(raw.templates) : null,
    tags: obj && Array.isArray(raw.tags) ? raw.tags.filter(t => typeof t === 'string') : null
  };
};

// Egyszerű tartalom-ujjlenyomat (FNV-1a) – ebből tudjuk, változott-e az adat a legutóbbi szinkron óta
const hashStr = str => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16) + ':' + str.length;
};
// UTF-8 biztos base64 (a GitHub API base64-ben kéri/adja a fájlt)
const b64encode = str => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64decode = b64 => {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

const loadJSON = (key, fallback) => {
  const raw = localStorage.getItem(key);
  return raw ? JSON.parse(raw) : fallback;
};

// ================== Számítások ==================
const partsOf = ex => ex.sets.flatMap(s => s.parts);
const e1rm = (w, r) => {
  w = num(w); r = num(r);
  if (w <= 0 || r <= 0) return 0;
  return r === 1 ? w : w * (1 + r / 30);           // Epley-képlet
};
const exerciseVolume = ex => partsOf(ex).reduce((s, p) => s + num(p.weight) * num(p.reps), 0);
const workoutVolume = w => w.exercises.reduce((s, ex) => s + exerciseVolume(ex), 0);
const exerciseMaxWeight = ex => partsOf(ex).reduce((m, p) => Math.max(m, num(p.weight)), 0);
const exerciseBestE1rm = ex => partsOf(ex).reduce((m, p) => Math.max(m, e1rm(p.weight, p.reps)), 0);
const hasData = ex => partsOf(ex).some(p => p.weight !== '' || p.reps !== '');

const fmtNum = n => (Math.round(n * 10) / 10).toLocaleString('hu-HU');
const setsSummary = ex => ex.sets
  .map(s => s.parts.map(p => {
    const w = num(p.weight), r = num(p.reps);
    if (!w && !r) return null;
    return w ? `${fmtNum(w)}×${r || '?'}` : `${r} ism.`;
  }).filter(Boolean).join('+'))
  .filter(Boolean).join(' · ');

// ================== Hang a stopperhez ==================
let audioCtx = null;
const primeAudio = () => {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* nincs hang */ }
};
const beep = () => {
  if (!audioCtx) return;
  try {
    [0, 0.25, 0.5].forEach(t => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      const s = audioCtx.currentTime + t;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.25, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
      o.start(s); o.stop(s + 0.2);
    });
  } catch { /* nincs hang */ }
};

createApp({
  setup() {
    // ================== Állapot ==================
    const workouts = ref([]);
    const templates = ref([]);
    const settings = reactive({
      tags: [...DEFAULT_TAGS],
      restSeconds: 90,
      lastBackup: null,
      backupSnoozeUntil: null
    });
    const theme = ref(localStorage.getItem(THEME_KEY) || 'system'); // 'system' | 'light' | 'dark'

    const view = ref('list');        // 'list' | 'progress' | 'settings' | 'edit'
    const editingWorkout = ref(null);
    const editSnapshot = ref('');
    const exerciseSearchText = ref('');
    const showAutocomplete = ref(false);
    const showTemplatePicker = ref(false);
    const toast = ref(null);
    const loadFailed = ref(false);
    let loaded = false;
    let toastTimer = null;

    const showToast = (message, type = 'ok') => {
      toast.value = { message, type };
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toast.value = null), 2800);
    };

    // ================== Téma ==================
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const systemDark = ref(media.matches);
    const onMedia = e => (systemDark.value = e.matches);
    const isDark = computed(() => theme.value === 'dark' || (theme.value === 'system' && systemDark.value));
    const applyTheme = () => {
      document.documentElement.classList.toggle('dark', isDark.value);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isDark.value ? '#0b0f17' : '#f4f6f1');
    };
    watch(isDark, applyTheme, { immediate: true });
    watch(theme, t => { try { localStorage.setItem(THEME_KEY, t); } catch {} });
    const cycleTheme = () => {
      theme.value = { system: 'light', light: 'dark', dark: 'system' }[theme.value];
      showToast({ system: 'Téma: rendszer szerint', light: 'Téma: világos', dark: 'Téma: sötét' }[theme.value]);
    };

    // ================== Betöltés / mentés ==================
    onMounted(() => {
      media.addEventListener ? media.addEventListener('change', onMedia) : media.addListener(onMedia);
      try {
        workouts.value = normalizeWorkouts(loadJSON(STORAGE_KEY, []));
        templates.value = normalizeTemplates(loadJSON(TEMPLATES_KEY, []));
        const s = loadJSON(SETTINGS_KEY, {});
        if (Array.isArray(s.tags) && s.tags.length) settings.tags = s.tags.filter(t => typeof t === 'string');
        if (Number.isFinite(s.restSeconds) && s.restSeconds > 0) settings.restSeconds = s.restSeconds;
        settings.lastBackup = s.lastBackup || null;
        settings.backupSnoozeUntil = s.backupSnoozeUntil || null;
        loaded = true;
      } catch (err) {
        console.error('Betöltési hiba:', err);
        loadFailed.value = true;
        showToast('A mentett adatok nem olvashatók – nem írom felül őket.', 'error');
      }
    });
    onUnmounted(() => media.removeEventListener && media.removeEventListener('change', onMedia));

    const persist = (key, value) => {
      if (!loaded) return;
      try { localStorage.setItem(key, JSON.stringify(value)); }
      catch (err) {
        console.error('Mentési hiba:', err);
        showToast('Nem sikerült menteni (betelt a tárhely?). Exportáld az adatokat!', 'error');
      }
    };
    watch(workouts, v => persist(STORAGE_KEY, v), { deep: true });
    watch(templates, v => persist(TEMPLATES_KEY, v), { deep: true });
    watch(settings, v => persist(SETTINGS_KEY, v), { deep: true });

    // ================== Statisztikák ==================
    const stats = computed(() => {
      const now = new Date();
      const monday = toDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)));
      const monthPrefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
      return {
        total: workouts.value.length,
        thisWeek: workouts.value.filter(w => w.date >= monday).length,
        thisMonth: workouts.value.filter(w => w.date.startsWith(monthPrefix)).length
      };
    });

    // Időrendben növekvő lista (PR-számításhoz)
    const workoutsAsc = computed(() => [...workouts.value].sort((a, b) => a.date.localeCompare(b.date)));

    // Egyéni csúcsok: "edzésId|gyakorlatkulcs" – ha a max súly nagyobb, mint bármelyik korábbi
    const prFlags = computed(() => {
      const best = new Map(), flags = new Set();
      workoutsAsc.value.forEach(w => {
        const seen = new Map();
        w.exercises.forEach(ex => {
          const k = nameKey(ex.name);
          seen.set(k, Math.max(seen.get(k) || 0, exerciseMaxWeight(ex)));
        });
        seen.forEach((max, k) => {
          if (max > 0 && best.has(k) && max > best.get(k)) flags.add(`${w.id}|${k}`);
          if (max > 0) best.set(k, Math.max(best.get(k) || 0, max));
        });
      });
      return flags;
    });
    const isPR = (workout, ex) => prFlags.value.has(`${workout.id}|${nameKey(ex.name)}`);
    const workoutPRCount = w => new Set(w.exercises.filter(ex => isPR(w, ex)).map(ex => nameKey(ex.name))).size;

    // ================== Lista: keresés, szűrés ==================
    const searchText = ref('');
    const filterTag = ref('');
    const filteredWorkouts = computed(() => {
      const q = nameKey(searchText.value);
      return workouts.value.filter(w =>
        (!filterTag.value || w.tags.includes(filterTag.value)) &&
        (!q || w.exercises.some(ex => nameKey(ex.name).includes(q)) || w.tags.some(t => nameKey(t).includes(q))));
    });
    const usedTags = computed(() => {
      const set = new Set();
      workouts.value.forEach(w => w.tags.forEach(t => set.add(t)));
      return [...settings.tags.filter(t => set.has(t)), ...[...set].filter(t => !settings.tags.includes(t))];
    });

    // ================== Mentés-emlékeztető ==================
    const showBackupReminder = computed(() => {
      if (!workouts.value.length) return false;
      const now = Date.now();
      if (settings.backupSnoozeUntil && now < settings.backupSnoozeUntil) return false;
      return !settings.lastBackup || now - settings.lastBackup > BACKUP_DAYS * DAY;
    });
    const daysSinceBackup = computed(() =>
      settings.lastBackup ? Math.floor((Date.now() - settings.lastBackup) / DAY) : null);
    const snoozeBackup = () => { settings.backupSnoozeUntil = Date.now() + 3 * DAY; };

    // ================== Gyakorlat-előzmények ==================
    const allExerciseNames = computed(() => {
      const names = new Map();
      workouts.value.forEach(w => w.exercises.forEach(e => {
        const k = nameKey(e.name);
        if (!names.has(k)) names.set(k, e.name.trim());   // a legfrissebb írásmód nyer (desc lista)
      }));
      templates.value.forEach(t => t.exercises.forEach(e => {
        const k = nameKey(e.name);
        if (!names.has(k)) names.set(k, e.name.trim());
      }));
      return [...names.values()].sort((a, b) => a.localeCompare(b, 'hu'));
    });

    const filteredExerciseNames = computed(() => {
      const q = nameKey(exerciseSearchText.value);
      const already = new Set((editingWorkout.value?.exercises || []).map(e => nameKey(e.name)));
      return allExerciseNames.value
        .filter(n => !already.has(nameKey(n)) && (!q || nameKey(n).includes(q)))
        .slice(0, 8);
    });
    const hideAutocomplete = () => setTimeout(() => (showAutocomplete.value = false), 120);

    // Legutóbbi alkalom (az aktuális edzés dátuma előtt vagy aznap, önmagát kihagyva)
    const lastPerformance = ex => {
      const w = editingWorkout.value;
      if (!w) return null;
      const k = nameKey(ex.name);
      for (const other of workouts.value) {            // csökkenő dátum szerint
        if (other.id === w.id || other.date > w.date) continue;
        const found = other.exercises.find(e => nameKey(e.name) === k && hasData(e));
        if (found) return { date: other.date, summary: setsSummary(found), exercise: found };
      }
      return null;
    };
    // Eddigi legjobb súly az aktuális edzésen kívül, a dátumáig
    const previousBestWeight = ex => {
      const w = editingWorkout.value;
      const k = nameKey(ex.name);
      let best = 0;
      workouts.value.forEach(o => {
        if (o.id === w.id || o.date > w.date) return;
        o.exercises.forEach(e => { if (nameKey(e.name) === k) best = Math.max(best, exerciseMaxWeight(e)); });
      });
      return best;
    };
    const isLivePR = ex => {
      const prev = previousBestWeight(ex);
      return prev > 0 && exerciseMaxWeight(ex) > prev;
    };
    const copyLastSets = ex => {
      const last = lastPerformance(ex);
      if (!last) return;
      ex.sets = last.exercise.sets.map(s => ({
        id: generateId(),
        parts: s.parts.map(p => ({ id: generateId(), weight: p.weight, reps: p.reps }))
      }));
    };

    // ================== Szerkesztő ==================
    // Összecsukott gyakorlatok (csak megjelenítés, az adatba nem kerül bele)
    const collapsed = reactive(new Set());
    const isCollapsed = ex => collapsed.has(ex.id);
    const toggleCollapse = ex => (collapsed.has(ex.id) ? collapsed.delete(ex.id) : collapsed.add(ex.id));
    const allCollapsed = computed(() => {
      const exs = editingWorkout.value?.exercises || [];
      return exs.length > 0 && exs.every(e => collapsed.has(e.id));
    });
    const toggleAllCollapsed = () => {
      const exs = editingWorkout.value.exercises;
      const close = !allCollapsed.value;
      exs.forEach(e => (close ? collapsed.add(e.id) : collapsed.delete(e.id)));
    };

    const openEditor = (workout, collapseFilled = false) => {
      collapsed.clear();
      if (collapseFilled) workout.exercises.filter(hasData).forEach(e => collapsed.add(e.id));
      editingWorkout.value = workout;
      editSnapshot.value = JSON.stringify(workout);
      exerciseSearchText.value = '';
      view.value = 'edit';
      window.scrollTo(0, 0);
    };
    const closeEditor = () => {
      view.value = 'list';
      editingWorkout.value = null;
      editSnapshot.value = '';
      stopRest();
      window.scrollTo(0, 0);
    };
    const cloneExercises = list => list.map(e => ({
      id: generateId(),
      name: e.name,
      sets: e.sets.map(s => ({ id: generateId(), parts: s.parts.map(p => ({ id: generateId(), weight: p.weight, reps: p.reps })) }))
    }));
    const blankWorkout = () => ({ id: generateId(), date: todayStr(), tags: [], exercises: [] });

    const startNewWorkout = () => {
      if (templates.value.length) showTemplatePicker.value = true;
      else openEditor(blankWorkout());
    };
    const startFromTemplate = tpl => {
      showTemplatePicker.value = false;
      const w = blankWorkout();
      if (tpl) { w.tags = [...tpl.tags]; w.exercises = cloneExercises(tpl.exercises); }
      openEditor(w);
    };
    const editWorkout = workout => openEditor(JSON.parse(JSON.stringify(workout)), true);
    const isExisting = computed(() => !!editingWorkout.value && workouts.value.some(w => w.id === editingWorkout.value.id));
    const isDirty = computed(() => !!editingWorkout.value && JSON.stringify(editingWorkout.value) !== editSnapshot.value);

    const saveWorkout = () => {
      const w = editingWorkout.value;
      if (!isValidDateStr(w.date)) { showToast('Adj meg egy érvényes dátumot!', 'error'); return; }
      const index = workouts.value.findIndex(x => x.id === w.id);
      if (index !== -1) workouts.value[index] = w; else workouts.value.unshift(w);
      sortDesc(workouts.value);
      const prs = workoutPRCount(w);
      closeEditor();
      showToast(prs ? `Elmentve – ${prs} új egyéni csúcs! 🏆` : (index !== -1 ? 'Edzés frissítve' : 'Edzés elmentve 💪'));
    };
    const cancelEdit = () => {
      if (!isDirty.value || confirm('Biztosan kilépsz? A nem mentett változtatások elvesznek.')) closeEditor();
    };
    const deleteWorkout = id => {
      if (confirm('Biztosan törölni szeretnéd ezt az edzést?')) {
        workouts.value = workouts.value.filter(w => w.id !== id);
        showToast('Edzés törölve');
      }
    };
    const duplicateWorkout = workout => {
      const w = blankWorkout();
      w.tags = [...workout.tags];
      w.exercises = cloneExercises(workout.exercises);
      openEditor(w);
    };

    const editorTags = computed(() => {
      const extra = (editingWorkout.value?.tags || []).filter(t => !settings.tags.includes(t));
      return [...settings.tags, ...extra];
    });
    const toggleTag = tag => {
      const tags = editingWorkout.value.tags;
      const i = tags.indexOf(tag);
      i === -1 ? tags.push(tag) : tags.splice(i, 1);
    };

    const newSet = (weight = '', reps = '') => ({ id: generateId(), parts: [{ id: generateId(), weight, reps }] });
    const addExercise = () => {
      const name = exerciseSearchText.value.trim();
      if (!name) return;
      const existing = allExerciseNames.value.find(n => nameKey(n) === nameKey(name));
      // a már kitöltött gyakorlatokat összecsukjuk, hogy az új legyen szem előtt
      editingWorkout.value.exercises.forEach(e => { if (hasData(e)) collapsed.add(e.id); });
      editingWorkout.value.exercises.push({ id: generateId(), name: existing || name, sets: [newSet()] });
      exerciseSearchText.value = '';
      showAutocomplete.value = false;
    };
    const selectExercise = name => { exerciseSearchText.value = name; addExercise(); };
    const deleteExercise = exercise => {
      if (hasData(exercise) && !confirm(`Törlöd a(z) „${exercise.name}” gyakorlatot az összes sorozatával?`)) return;
      editingWorkout.value.exercises = editingWorkout.value.exercises.filter(e => e.id !== exercise.id);
    };
    const moveExercise = (index, dir) => {
      const list = editingWorkout.value.exercises, j = index + dir;
      if (j < 0 || j >= list.length) return;
      [list[index], list[j]] = [list[j], list[index]];
    };
    const addSet = exercise => {
      const lastSet = exercise.sets[exercise.sets.length - 1];
      const lastPart = lastSet && lastSet.parts[lastSet.parts.length - 1];
      exercise.sets.push(newSet(lastPart ? lastPart.weight : '', lastPart ? lastPart.reps : ''));
    };
    const deleteSet = (exercise, setId) => { exercise.sets = exercise.sets.filter(s => s.id !== setId); };
    const addPart = set => {
      const last = set.parts[set.parts.length - 1];
      set.parts.push({ id: generateId(), weight: last ? last.weight : '', reps: last ? last.reps : '' });
    };
    const deletePart = (set, partId) => {
      if (set.parts.length > 1) set.parts = set.parts.filter(p => p.id !== partId);
    };

    // ================== Pihenő stopper ==================
    const restEnd = ref(null);
    const restTotal = ref(0);
    const nowTick = ref(Date.now());
    let restTimer = null;
    const restRemaining = computed(() => restEnd.value ? Math.max(0, Math.ceil((restEnd.value - nowTick.value) / 1000)) : 0);
    const restProgress = computed(() => restTotal.value ? restRemaining.value / restTotal.value : 0);
    const fmtClock = s => `${Math.floor(s / 60)}:${pad(s % 60)}`;
    const tick = () => {
      nowTick.value = Date.now();
      if (restEnd.value && nowTick.value >= restEnd.value) {
        stopRest();
        beep();
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        showToast('Lejárt a pihenő – jöhet a következő sorozat! 💪');
      }
    };
    const startRest = (seconds = settings.restSeconds) => {
      primeAudio();
      restTotal.value = seconds;
      restEnd.value = Date.now() + seconds * 1000;
      nowTick.value = Date.now();
      clearInterval(restTimer);
      restTimer = setInterval(tick, 250);
    };
    const adjustRest = delta => {
      if (!restEnd.value) return;
      restEnd.value = Math.max(Date.now() + 1000, restEnd.value + delta * 1000);
      restTotal.value = Math.max(restTotal.value + delta, restRemaining.value);
      nowTick.value = Date.now();
    };
    function stopRest() {
      clearInterval(restTimer);
      restTimer = null;
      restEnd.value = null;
    }
    const restPresets = [60, 90, 120, 180];

    // ================== Sablonok ==================
    const saveAsTemplate = () => {
      const w = editingWorkout.value;
      if (!w.exercises.length) { showToast('Adj hozzá legalább egy gyakorlatot!', 'error'); return; }
      const name = prompt('Sablon neve:', w.tags.join(' + ') || 'Új sablon');
      if (!name || !name.trim()) return;
      const existing = templates.value.find(t => nameKey(t.name) === nameKey(name));
      if (existing && !confirm(`Már van „${existing.name}” nevű sablon. Felülírod?`)) return;
      const tpl = { id: existing ? existing.id : generateId(), name: name.trim(), tags: [...w.tags], exercises: cloneExercises(w.exercises) };
      if (existing) templates.value.splice(templates.value.indexOf(existing), 1, tpl);
      else templates.value.push(tpl);
      showToast(`Sablon mentve: ${tpl.name}`);
    };
    const renameTemplate = tpl => {
      const name = prompt('Új név:', tpl.name);
      if (name && name.trim()) tpl.name = name.trim();
    };
    const deleteTemplate = tpl => {
      if (confirm(`Törlöd a(z) „${tpl.name}” sablont?`)) templates.value = templates.value.filter(t => t.id !== tpl.id);
    };

    // ================== Címkék ==================
    const newTagText = ref('');
    const addTag = () => {
      const t = newTagText.value.trim();
      if (!t) return;
      if (settings.tags.some(x => nameKey(x) === nameKey(t))) { showToast('Ez a címke már létezik', 'error'); return; }
      settings.tags.push(t);
      newTagText.value = '';
    };
    const removeTag = tag => {
      const used = workouts.value.filter(w => w.tags.includes(tag)).length;
      const msg = used
        ? `A(z) „${tag}” címkét ${used} edzésen használtad. A listából eltűnik, de a régi edzéseken megmarad. Törlöd?`
        : `Törlöd a(z) „${tag}” címkét?`;
      if (confirm(msg)) settings.tags = settings.tags.filter(t => t !== tag);
    };
    const moveTag = (i, dir) => {
      const j = i + dir;
      if (j < 0 || j >= settings.tags.length) return;
      [settings.tags[i], settings.tags[j]] = [settings.tags[j], settings.tags[i]];
    };
    const resetTags = () => {
      if (confirm('Visszaállítod az alap címkéket?')) settings.tags = [...DEFAULT_TAGS];
    };

    // ================== Haladás ==================
    const progressSearch = ref('');
    const selectedExercise = ref(null);      // nameKey
    const metric = ref('e1rm');              // 'e1rm' | 'weight' | 'volume'
    const metricLabels = { e1rm: 'Becsült 1RM', weight: 'Max súly', volume: 'Volumen' };

    const exerciseIndex = computed(() => {
      const map = new Map();
      workouts.value.forEach(w => w.exercises.forEach(ex => {
        if (!hasData(ex)) return;
        const k = nameKey(ex.name);
        const item = map.get(k) || { key: k, name: ex.name.trim(), count: 0, lastDate: w.date, bestWeight: 0, bestE1rm: 0 };
        item.count++;
        item.bestWeight = Math.max(item.bestWeight, exerciseMaxWeight(ex));
        item.bestE1rm = Math.max(item.bestE1rm, exerciseBestE1rm(ex));
        map.set(k, item);
      }));
      return [...map.values()];
    });
    const filteredExerciseIndex = computed(() => {
      const q = nameKey(progressSearch.value);
      return exerciseIndex.value.filter(e => !q || e.key.includes(q));
    });
    const selectedInfo = computed(() => exerciseIndex.value.find(e => e.key === selectedExercise.value) || null);

    const series = computed(() => {
      const k = selectedExercise.value;
      if (!k) return [];
      const out = [];
      workoutsAsc.value.forEach(w => {
        const exs = w.exercises.filter(e => nameKey(e.name) === k && hasData(e));
        if (!exs.length) return;
        const value = metric.value === 'weight' ? Math.max(...exs.map(exerciseMaxWeight))
          : metric.value === 'volume' ? exs.reduce((s, e) => s + exerciseVolume(e), 0)
          : Math.max(...exs.map(exerciseBestE1rm));
        out.push({ date: w.date, value: round1(value), summary: exs.map(setsSummary).join(' · '), pr: exs.some(e => isPR(w, e)) });
      });
      return out;
    });

    // SVG grafikon geometria
    const chart = computed(() => {
      const W = 340, H = 190, L = 40, R = 12, T = 14, B = 26;
      const pts = series.value;
      if (!pts.length) return null;
      const vals = pts.map(p => p.value);
      let min = Math.min(...vals), max = Math.max(...vals);
      if (min === max) { min = Math.max(0, min - 5); max = max + 5; }
      const span = max - min;
      const step = niceStep(span / 4);
      const y0 = Math.max(0, Math.floor((min - span * 0.08) / step) * step);
      const y1 = Math.ceil((max + span * 0.08) / step) * step;
      const t0 = parseLocalDate(pts[0].date).getTime();
      const t1 = parseLocalDate(pts[pts.length - 1].date).getTime();
      const x = d => pts.length === 1 ? (L + W - R) / 2 : L + ((parseLocalDate(d).getTime() - t0) / (t1 - t0 || 1)) * (W - L - R);
      const y = v => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
      const ticks = [];
      for (let v = y0; v <= y1 + 1e-9; v += step) ticks.push({ v: round1(v), y: y(v) });
      const points = pts.map(p => ({ ...p, x: x(p.date), y: y(p.value) }));
      return {
        W, H, L, R, T, B, ticks, points,
        path: points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
        area: points.length > 1
          ? `M${points[0].x.toFixed(1)},${H - B} ` + points.map(p => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + ` L${points[points.length - 1].x.toFixed(1)},${H - B} Z`
          : ''
      };
    });
    function niceStep(raw) {
      if (raw <= 0) return 1;
      const p = Math.pow(10, Math.floor(Math.log10(raw)));
      const f = raw / p;
      return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
    }
    const hoverIndex = ref(null);
    const onChartMove = evt => {
      const c = chart.value;
      if (!c) return;
      const svg = evt.currentTarget;
      const rect = svg.getBoundingClientRect();
      const px = ((evt.clientX - rect.left) / rect.width) * c.W;
      let best = 0, dist = Infinity;
      c.points.forEach((p, i) => { const d = Math.abs(p.x - px); if (d < dist) { dist = d; best = i; } });
      hoverIndex.value = best;
    };
    const hoverPoint = computed(() => (chart.value && hoverIndex.value != null) ? chart.value.points[hoverIndex.value] : null);
    watch([selectedExercise, metric], () => (hoverIndex.value = null));

    const openProgressFor = name => {
      selectedExercise.value = nameKey(name);
      view.value = 'progress';
      window.scrollTo(0, 0);
    };

    // ================== Megjelenítés ==================
    const formatDate = s => parseLocalDate(s).toLocaleDateString('hu-HU', { year: 'numeric', month: 'short', day: 'numeric' });
    const formatShortDate = s => parseLocalDate(s).toLocaleDateString('hu-HU', { month: 'short', day: 'numeric' });
    const formatDay = s => parseLocalDate(s).getDate();
    const formatMonth = s => parseLocalDate(s).toLocaleDateString('hu-HU', { month: 'short' }).replace('.', '');
    const formatWeekday = s => parseLocalDate(s).toLocaleDateString('hu-HU', { weekday: 'long' });
    const formatNumber = n => Math.round(n).toLocaleString('hu-HU');
    const metricUnit = computed(() => 'kg');

    const goTo = v => { view.value = v; window.scrollTo(0, 0); };

    // ================== Export / Import ==================
    const dataPayload = () => ({
      app: 'workout-tracker',
      version: 2,
      exportedAt: new Date().toISOString(),
      workouts: workouts.value,
      templates: templates.value,
      tags: settings.tags
    });
    const exportData = () => {
      const blob = new Blob([JSON.stringify(dataPayload(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `edzesek_mentes_${todayStr()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      settings.lastBackup = Date.now();
      settings.backupSnoozeUntil = null;
      showToast('Mentés elkészült – tedd biztonságos helyre (pl. OneDrive)!');
    };

    const importData = event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = e => {
        try {
          const parsed = parseBackup(JSON.parse(e.target.result));
          if (!parsed) { showToast('Érvénytelen fájlformátum!', 'error'); return; }
          const extra = parsed.templates ? ` és ${parsed.templates.length} sablon` : '';
          if (!confirm(`${parsed.workouts.length} edzés${extra} található a fájlban. Felülírod vele a jelenlegi adatokat? Ez nem visszavonható.`)) return;
          loaded = true;
          loadFailed.value = false;
          workouts.value = parsed.workouts;
          if (parsed.templates) templates.value = parsed.templates;
          if (parsed.tags && parsed.tags.length) settings.tags = [...new Set([...settings.tags, ...parsed.tags])];
          showToast('Sikeres importálás!');
        } catch (err) {
          showToast('Hiba történt a fájl beolvasásakor.', 'error');
        }
      };
      reader.readAsText(file);
    };


    // ================== GitHub szinkron ==================
    // Az adatok egy (lehetőleg PRIVÁT) GitHub-repó egy JSON-fájljába mentődnek a GitHub API-n keresztül.
    const SYNC_DEFAULTS = { owner: 'kosztelp', repo: 'data', path: 'workout-tracker/edzesek.json' };
    const sync = reactive({ ...SYNC_DEFAULTS, token: '', auto: true, lastSha: null, lastHash: null, lastSyncAt: null, tokenExpires: '' });
    try { Object.assign(sync, JSON.parse(localStorage.getItem(SYNC_KEY) || '{}')); } catch { /* nincs mentett beállítás */ }
    // Ha még nincs bekötve (nincs token), a régi üres/alapértelmezett mezőket a közös „data” repóra állítjuk.
    if (!sync.token) {
      if (!sync.owner) sync.owner = SYNC_DEFAULTS.owner;
      if (!sync.repo || sync.repo === 'adat') sync.repo = SYNC_DEFAULTS.repo;
      if (!sync.path || sync.path === 'edzesek.json') sync.path = SYNC_DEFAULTS.path;
    }
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(sync)); } catch {}
    watch(sync, v => { try { localStorage.setItem(SYNC_KEY, JSON.stringify(v)); } catch {} }, { deep: true });

    // Token lejárat: a GitHub nem mondja meg megbízhatóan a böngészőnek, ezért a dátumot mi tároljuk (új token beillesztésekor +180 nap, átírható).
    const isoDay = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    watch(() => sync.token, (n, o) => {
      if (n && n !== o) sync.tokenExpires = isoDay(Date.now() + 180 * 86400000);
      if (!n) sync.tokenExpires = '';
    });
    const syncAuthFailed = ref(false);
    const tokenDaysLeft = computed(() => {
      if (!sync.token || !sync.tokenExpires) return null;
      const end = new Date(sync.tokenExpires + 'T23:59:59');
      return Math.floor((end - Date.now()) / 86400000);
    });
    const tokenNotice = computed(() => {
      if (!sync.token) return null;
      if (syncAuthFailed.value || (tokenDaysLeft.value !== null && tokenDaysLeft.value < 0))
        return { level: 'expired', text: 'A GitHub-token lejárt vagy érvénytelen, ezért a szinkron áll. Az adataid itt a telefonon és a GitHubon is megvannak. Hozz létre új tokent, és írd be a Beállításokban.' };
      if (tokenDaysLeft.value !== null && tokenDaysLeft.value <= 14)
        return { level: 'soon', text: `A GitHub-token ${tokenDaysLeft.value <= 0 ? 'ma' : tokenDaysLeft.value + ' nap múlva'} lejár. Hozz létre újat, és írd be a Beállításokban.` };
      return null;
    });
    const syncState = ref('idle');     // 'idle' | 'busy' | 'ok' | 'error'
    const syncError = ref('');
    const syncConfigured = computed(() => !!(sync.owner.trim() && sync.repo.trim() && sync.path.trim() && sync.token.trim()));
    const dataHash = computed(() => hashStr(JSON.stringify([workouts.value, templates.value, settings.tags])));
    const syncDirty = computed(() => dataHash.value !== sync.lastHash);

    const ghBase = () => `https://api.github.com/repos/${encodeURIComponent(sync.owner.trim())}/${encodeURIComponent(sync.repo.trim())}`;
    const ghFileUrl = () => `${ghBase()}/contents/${sync.path.trim().replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`;
    const ghHeaders = (extra = {}) => ({
      Authorization: `Bearer ${sync.token.trim()}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...extra
    });
    const ghError = async (res, what) => {
      let msg = '';
      try { msg = (await res.json()).message || ''; } catch {}
      const e = new Error(
        res.status === 401 ? 'Érvénytelen vagy lejárt token.' :
        res.status === 403 ? 'A tokennek nincs joga ehhez a repóhoz (Contents: Read and write kell).' :
        res.status === 404 ? 'Nem található a repó, vagy a token nem fér hozzá.' :
        `GitHub hiba (${res.status}${what ? ', ' + what : ''})${msg ? ': ' + msg : ''}`);
      e.status = res.status;
      return e;
    };
    const ghGet = async () => {
      const res = await fetch(ghFileUrl(), { headers: ghHeaders(), cache: 'no-store' });
      if (res.status === 404) {
        // a fájl még nem létezik – de a repó elérhető?
        const repo = await fetch(ghBase(), { headers: ghHeaders(), cache: 'no-store' });
        if (!repo.ok) throw await ghError(repo, 'repó');
        return null;
      }
      if (!res.ok) throw await ghError(res, 'letöltés');
      const meta = await res.json();
      if (Array.isArray(meta) || meta.type !== 'file') throw new Error('A megadott útvonal nem fájl.');
      let text;
      if (meta.content) text = b64decode(meta.content);
      else {   // 1 MB fölött a GitHub nem küldi a tartalmat – ilyenkor nyersen kérjük le
        const raw = await fetch(ghFileUrl(), { headers: ghHeaders({ Accept: 'application/vnd.github.raw+json' }), cache: 'no-store' });
        if (!raw.ok) throw await ghError(raw, 'letöltés');
        text = await raw.text();
      }
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('A GitHubon lévő fájl nem érvényes JSON.'); }
      const parsed = parseBackup(data);
      if (!parsed) throw new Error('A GitHubon lévő fájl nem edzésadat.');
      return { sha: meta.sha, parsed };
    };
    const ghPut = async sha => {
      const body = {
        message: `Edzésadatok frissítése – ${new Date().toLocaleString('hu-HU')}`,
        content: b64encode(JSON.stringify(dataPayload(), null, 2))
      };
      if (sha) body.sha = sha;
      const res = await fetch(ghFileUrl(), { method: 'PUT', headers: ghHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
      if (res.status === 409 || res.status === 422) { const e = new Error('conflict'); e.conflict = true; throw e; }
      if (!res.ok) throw await ghError(res, 'feltöltés');
      return (await res.json()).content.sha;
    };

    const applyRemote = parsed => {
      workouts.value = parsed.workouts;
      if (parsed.templates) templates.value = parsed.templates;
      if (parsed.tags && parsed.tags.length) settings.tags = parsed.tags;
    };
    // Ütközéskor (itt is és a GitHubon is változott) nem dobunk el semmit: összefésülünk azonosító szerint, azonos elemnél a helyi nyer
    const mergeRemote = parsed => {
      const w = new Map(parsed.workouts.map(x => [x.id, x]));
      workouts.value.forEach(x => w.set(x.id, x));
      workouts.value = sortDesc([...w.values()]);
      if (parsed.templates) {
        const t = new Map(parsed.templates.map(x => [x.id, x]));
        templates.value.forEach(x => t.set(x.id, x));
        templates.value = [...t.values()];
      }
      if (parsed.tags) settings.tags = [...new Set([...settings.tags, ...parsed.tags])];
    };
    const markSynced = () => {
      sync.lastSyncAt = Date.now();
      syncAuthFailed.value = false;
      syncState.value = 'ok';
      settings.lastBackup = Date.now();       // a GitHub-mentés is mentésnek számít
      settings.backupSnoozeUntil = null;
    };

    async function doSync({ silent = false, mode = 'sync' } = {}) {
      syncState.value = 'busy';
      syncError.value = '';
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const remote = await ghGet();
          if (mode === 'pull') {
            if (!remote) throw new Error('A GitHubon még nincs mentett fájl.');
            applyRemote(remote.parsed);
            sync.lastSha = remote.sha; sync.lastHash = dataHash.value; markSynced();
            if (!silent) showToast('Letöltve a GitHubról');
            return;
          }
          let merged = false;
          if (remote && remote.sha !== sync.lastSha) {
            const localEmpty = !workouts.value.length && !templates.value.length;
            if (!syncDirty.value || localEmpty) {
              applyRemote(remote.parsed);
              sync.lastSha = remote.sha; sync.lastHash = dataHash.value; markSynced();
              if (!silent) showToast('Frissítve a GitHubról');
              return;
            }
            mergeRemote(remote.parsed);
            merged = true;
          }
          if (remote && !syncDirty.value) {
            sync.lastSha = remote.sha; markSynced();
            if (!silent) showToast('Minden naprakész');
            return;
          }
          try {
            const hashBefore = dataHash.value;
            const sha = await ghPut(remote ? remote.sha : null);
            sync.lastSha = sha; sync.lastHash = hashBefore; markSynced();
            if (!silent || merged) showToast(merged ? 'Összefésültem a GitHubos és a helyi adatokat' : 'Feltöltve a GitHubra');
            if (syncDirty.value) scheduleSync();       // feltöltés közben is változott valami
            return;
          } catch (e) {
            if (e.conflict) continue;                   // közben máshonnan is mentettek – újrapróbáljuk
            throw e;
          }
        }
        throw new Error('Ütközés a GitHubon – próbáld újra.');
      } catch (e) {
        syncState.value = 'error';
        syncAuthFailed.value = e.status === 401;
        syncError.value = (e instanceof TypeError) ? 'Nincs internet, vagy a GitHub nem érhető el.' : e.message;
        if (!silent) showToast('Szinkron hiba: ' + syncError.value, 'error');
      }
    }
    let syncPromise = null;
    let syncTimer = null;
    const syncNow = (opts = {}) => {
      if (!syncConfigured.value || loadFailed.value) return Promise.resolve();
      if (syncPromise) return syncPromise;
      syncPromise = doSync(opts).finally(() => { syncPromise = null; });
      return syncPromise;
    };
    function scheduleSync() {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => syncNow({ silent: true }), 2500);
    }
    // helyi változás után automatikus feltöltés
    watch(dataHash, () => {
      if (loaded && sync.auto && syncConfigured.value && syncDirty.value) scheduleSync();
    });
    // indításkor, visszatéréskor és újra online állapotban frissítünk
    const autoSync = () => { if (loaded && sync.auto && syncConfigured.value) syncNow({ silent: true }); };
    onMounted(() => {
      autoSync();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });
      window.addEventListener('online', autoSync);
    });

    const connectSync = async () => {
      if (!syncConfigured.value) { showToast('Töltsd ki mind a négy mezőt!', 'error'); return; }
      sync.owner = sync.owner.trim(); sync.repo = sync.repo.trim(); sync.path = sync.path.trim(); sync.token = sync.token.trim();
      if (sync.lastHash === null) sync.lastSha = null;   // új kapcsolat: az első szinkron összefésül
      await syncNow();
    };
    const pullFromGitHub = async () => {
      if (!confirm('Letöltöd a GitHubon lévő adatokat? Ez felülírja az ezen az eszközön lévő edzéseket.')) return;
      await syncNow({ mode: 'pull' });
    };
    const disconnectSync = () => {
      if (!confirm('Leválasztod a GitHubot? Az adatok itt és a GitHubon is megmaradnak, csak a szinkron áll le, és a token törlődik erről az eszközről.')) return;
      Object.assign(sync, { token: '', lastSha: null, lastHash: null, lastSyncAt: null });
      syncState.value = 'idle';
      syncError.value = '';
      syncAuthFailed.value = false;
    };
    // ha a repó/fájl/felhasználó megváltozik, a korábbi szinkronállapot már nem érvényes
    watch(() => [sync.owner, sync.repo, sync.path], () => { sync.lastSha = null; sync.lastHash = null; });
    const formatDateTime = ts => ts ? new Date(ts).toLocaleString('hu-HU', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

    // ================== Strava ==================
    // Az app a szinkron mappájába (pl. workout-tracker/) egy kérésfájlt ír; a data repó GitHub Actionje
    // ebből hozza létre a Strava-tevékenységet, és az eredményt egy állapotfájlba írja vissza.
    const STRAVA_KEY = 'workout-tracker-strava';
    const strava = reactive({ enabled: false, clientId: '', defaultTime: '18:00', queue: [], status: { results: {} }, checkedAt: null });
    try { Object.assign(strava, JSON.parse(localStorage.getItem(STRAVA_KEY) || '{}')); } catch {}
    if (!strava.status || typeof strava.status !== 'object') strava.status = { results: {} };
    if (!strava.status.results) strava.status.results = {};
    if (!Array.isArray(strava.queue)) strava.queue = [];
    watch(strava, v => { try { localStorage.setItem(STRAVA_KEY, JSON.stringify(v)); } catch {} }, { deep: true });

    const stravaBusy = ref(false);
    const stravaSheet = ref(null);   // { workout, name, time, minutes }
    const sidePath = name => {
      const p = sync.path.trim().replace(/^\/+/, '');
      const i = p.lastIndexOf('/');
      return (i >= 0 ? p.slice(0, i + 1) : '') + name;
    };
    const ghPathUrl = path => `${ghBase()}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    const ghReadJson = async path => {
      const res = await fetch(ghPathUrl(path), { headers: ghHeaders(), cache: 'no-store' });
      if (res.status === 404) return null;
      if (!res.ok) throw await ghError(res, 'Strava fájl');
      const meta = await res.json();
      try { return { sha: meta.sha, data: JSON.parse(b64decode(meta.content || '')) }; }
      catch { return { sha: meta.sha, data: null }; }
    };

    const stravaInfo = w => {
      const reqs = strava.queue.filter(q => q.workoutId === w.id);
      if (!reqs.length) return null;
      const res = strava.status.results || {};
      const ok = reqs.find(q => res[q.id] && res[q.id].ok);
      if (ok) return { state: 'sent', activityId: res[ok.id].activityId };
      const last = reqs.reduce((a, b) => (a.requestedAt > b.requestedAt ? a : b));
      const r = res[last.id];
      if (!r) return { state: 'pending' };
      return { state: 'error', error: r.error || 'Ismeretlen hiba' };
    };
    const stravaAuth = computed(() => strava.status.auth || null);

    let stravaPoll = null;
    const refreshStrava = async ({ silent = true } = {}) => {
      if (!syncConfigured.value) { if (!silent) showToast('Előbb állítsd be a GitHub szinkront!', 'error'); return; }
      try {
        const [st, q] = await Promise.all([ghReadJson(sidePath('strava-status.json')), ghReadJson(sidePath('strava-queue.json'))]);
        if (st && st.data) strava.status = { results: {}, ...st.data };
        if (q && q.data && Array.isArray(q.data.requests)) {
          const m = new Map(strava.queue.map(x => [x.id, x]));
          q.data.requests.forEach(x => x && x.id && m.set(x.id, x));
          strava.queue = [...m.values()].slice(-300);
        }
        strava.checkedAt = Date.now();
        if (!silent) showToast('Strava-állapot frissítve.');
      } catch (e) {
        if (!silent) showToast('Strava: ' + ((e instanceof TypeError) ? 'nincs internet.' : e.message), 'error');
      }
    };
    const hasPendingStrava = () => strava.queue.some(q => !(strava.status.results || {})[q.id]);
    const startStravaPoll = () => {
      clearInterval(stravaPoll);
      let n = 0;
      stravaPoll = setInterval(async () => {
        n++;
        if (document.visibilityState !== 'visible') return;
        await refreshStrava();
        if (!hasPendingStrava() || n >= 24) clearInterval(stravaPoll);   // max. ~4 perc
      }, 10000);
    };

    const stravaDescription = w => {
      const lines = w.exercises
        .map(ex => { const s = setsSummary(ex); return s ? `${ex.name}: ${s}` : (ex.sets.length ? `${ex.name}: ${ex.sets.length} sorozat` : null); })
        .filter(Boolean);
      const vol = workoutVolume(w);
      if (vol > 0) lines.push('', `Összesen: ${fmtNum(vol)} kg`);
      return lines.join('\n');
    };
    const openStravaSheet = w => {
      if (!syncConfigured.value) { showToast('A Stravára küldéshez előbb állítsd be a GitHub szinkront!', 'error'); return; }
      const sets = w.exercises.reduce((s, ex) => s + ex.sets.length, 0);
      const minutes = Math.min(150, Math.max(30, Math.round((sets * 4) / 5) * 5));
      stravaSheet.value = {
        workout: w,
        name: w.tags.length ? `Súlyzós edzés – ${w.tags.join(', ')}` : 'Súlyzós edzés',
        time: strava.defaultTime || '18:00',
        minutes
      };
    };
    const localIso = (date, time) => {
      const d = new Date(`${date}T${time}:00`);
      const off = -d.getTimezoneOffset();
      const sign = off >= 0 ? '+' : '-';
      const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0'), mm = String(Math.abs(off) % 60).padStart(2, '0');
      return `${date}T${time}:00${sign}${hh}:${mm}`;
    };
    const sendToStrava = async () => {
      const sh = stravaSheet.value;
      if (!sh || stravaBusy.value) return;
      const minutes = Math.round(Number(sh.minutes));
      if (!/^\d{2}:\d{2}$/.test(sh.time || '')) { showToast('Adj meg kezdési időt!', 'error'); return; }
      if (!(minutes >= 1 && minutes <= 600)) { showToast('Az időtartam 1 és 600 perc között legyen!', 'error'); return; }
      const w = sh.workout;
      const req = {
        id: generateId(), workoutId: w.id,
        name: (sh.name || '').trim() || 'Súlyzós edzés',
        sport_type: 'WeightTraining',
        start_date_local: localIso(w.date, sh.time),
        elapsed_time: minutes * 60,
        description: stravaDescription(w),
        requestedAt: new Date().toISOString()
      };
      stravaBusy.value = true;
      try {
        const path = sidePath('strava-queue.json');
        for (let attempt = 0; ; attempt++) {
          const cur = await ghReadJson(path);
          const list = (cur && cur.data && Array.isArray(cur.data.requests)) ? cur.data.requests : [];
          const body = {
            message: `Strava kérés – ${new Date().toLocaleString('hu-HU')}`,
            content: b64encode(JSON.stringify({ requests: [...list, req].slice(-300) }, null, 1))
          };
          if (cur) body.sha = cur.sha;
          const res = await fetch(ghPathUrl(path), { method: 'PUT', headers: ghHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
          if (res.ok) break;
          if ((res.status === 409 || res.status === 422) && attempt < 2) continue;   // közben más írt – újra
          throw await ghError(res, 'Strava kérés');
        }
        strava.queue = [...strava.queue.filter(q => q.id !== req.id), req].slice(-300);
        stravaSheet.value = null;
        showToast('Elküldve – a Strava általában 1–2 percen belül frissül.');
        startStravaPoll();
      } catch (e) {
        showToast('Strava: ' + ((e instanceof TypeError) ? 'nincs internet, próbáld később.' : e.message), 'error');
      } finally {
        stravaBusy.value = false;
      }
    };
    const stravaAuthUrl = computed(() => {
      const id = String(strava.clientId || '').trim();
      if (!/^\d+$/.test(id)) return '';
      return `https://www.strava.com/oauth/authorize?client_id=${id}&response_type=code&redirect_uri=${encodeURIComponent('http://localhost')}&approval_prompt=force&scope=activity:write`;
    });
    onMounted(() => {
      if (strava.enabled && syncConfigured.value) { refreshStrava(); if (hasPendingStrava()) startStravaPoll(); }
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && strava.enabled && syncConfigured.value) refreshStrava();
      });
    });

    // Böngésző "vissza" gomb a szerkesztőben ne zárja be csendben az appot
    window.addEventListener('beforeunload', e => {
      if (view.value === 'edit' && isDirty.value) { e.preventDefault(); e.returnValue = ''; }
    });

    return {
      // állapot
      workouts, templates, settings, theme, isDark, view, editingWorkout, exerciseSearchText,
      showAutocomplete, showTemplatePicker, toast, loadFailed, stats, isDirty, isExisting,
      // lista
      searchText, filterTag, filteredWorkouts, usedTags, showBackupReminder, daysSinceBackup, snoozeBackup,
      isPR, workoutPRCount, duplicateWorkout,
      // szerkesztő
      filteredExerciseNames, hideAutocomplete, editorTags, lastPerformance, isLivePR, copyLastSets,
      startNewWorkout, startFromTemplate, editWorkout, saveWorkout, cancelEdit, deleteWorkout, toggleTag,
      addExercise, selectExercise, deleteExercise, moveExercise, addSet, deleteSet, addPart, deletePart,
      isCollapsed, toggleCollapse, allCollapsed, toggleAllCollapsed, setsSummary,
      // GitHub szinkron
      strava, stravaBusy, stravaSheet, stravaInfo, stravaAuth, stravaAuthUrl, openStravaSheet, sendToStrava, refreshStrava,
      sync, tokenNotice, tokenDaysLeft, syncState, syncError, syncConfigured, syncDirty, syncNow, connectSync, pullFromGitHub, disconnectSync, formatDateTime,
      // stopper
      restEnd, restRemaining, restProgress, restPresets, startRest, stopRest, adjustRest, fmtClock,
      // sablonok, címkék
      saveAsTemplate, renameTemplate, deleteTemplate, newTagText, addTag, removeTag, moveTag, resetTags,
      // haladás
      progressSearch, selectedExercise, selectedInfo, filteredExerciseIndex, metric, metricLabels, metricUnit,
      series, chart, hoverIndex, hoverPoint, onChartMove, openProgressFor,
      // segédek
      cycleTheme, goTo, formatDate, formatShortDate, formatDay, formatMonth, formatWeekday, formatNumber, fmtNum,
      workoutVolume, exerciseMaxWeight, exportData, importData
    };
  }
}).mount('#app');
