const date = document.querySelector('#date');
const amount = document.querySelector('#amount');
const save = document.querySelector('#save');
const status = document.querySelector('#status');
const days = document.querySelector('#days');
const total = document.querySelector('#total');
const empty = document.querySelector('#empty');
const theme = document.querySelector('#theme');
const dialog = document.querySelector('#reset-dialog');
const reset = document.querySelector('#reset');
const confirmReset = document.querySelector('#confirm-reset');
const cancelReset = document.querySelector('#cancel-reset');
const resetStatus = document.querySelector('#reset-status');
const storageKey = 'laundry-ledger';
const money = new Intl.NumberFormat('gu-IN-u-nu-gujr', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2
});
const dayFormat = new Intl.DateTimeFormat('gu-IN-u-nu-gujr', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
});

function today() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

let automaticDate = today();
date.value = automaticDate;
let pending;
let saving = false;
let submitted = false;
let resetting = false;

function applyTheme(value) {
  const [red, green, blue] = value.slice(1).match(/../g).map(hex => {
    const channel = Number.parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const root = document.documentElement;
  root.style.setProperty('--hero', value);
  root.style.setProperty('--hero-text', luminance > 0.179 ? '#000' : '#fff');
  document.querySelector('meta[name="theme-color"]').content = value;
}

try {
  const savedTheme = localStorage.getItem('laundry-theme');
  const previousColors = new Map([
    ['green', '#103e39'], ['blue', '#143a62'], ['purple', '#482d60'], ['orange', '#66321d']
  ]);
  const color = previousColors.get(savedTheme) ?? savedTheme;
  if (/^#[0-9a-f]{6}$/i.test(color)) theme.value = color;
} catch {}
applyTheme(theme.value);
theme.addEventListener('input', () => applyTheme(theme.value));
theme.addEventListener('change', () => {
  applyTheme(theme.value);
  try { localStorage.setItem('laundry-theme', theme.value); } catch {}
});

function refreshDate() {
  if (date.value === automaticDate) date.value = today();
  automaticDate = today();
}

function message(value, error = false) {
  status.textContent = value;
  status.toggleAttribute('data-error', error);
}

function render(ledger) {
  total.textContent = money.format(ledger.total / 100);
  empty.hidden = ledger.days.length > 0;
  days.replaceChildren(...ledger.days.map(day => {
    const row = document.createElement('li');
    const label = document.createElement('time');
    const value = document.createElement('strong');
    label.dateTime = day.date;
    label.textContent = dayFormat.format(new Date(day.date + 'T00:00:00Z'));
    value.textContent = money.format(day.paise / 100);
    row.append(label, value);
    return row;
  }));
}

function showLedger(ledger) {
  render(ledger);
  try { localStorage.setItem(storageKey, JSON.stringify(ledger)); } catch {}
}

async function loadLedger() {
  try {
    const response = await fetch('/api/ledger', { cache: 'no-store' });
    if (!response.ok) throw new Error('Ledger unavailable');
    const ledger = await response.json();
    if (!submitted) showLedger(ledger);
  } catch {
    if (submitted) return;
    try {
      const cached = JSON.parse(localStorage.getItem(storageKey));
      if (cached) render(cached);
    } catch {}
    message('સર્વર સાથે જોડાણ નથી. રકમ સાચવવા માટે ફરી જોડાઓ.', true);
  }
}

document.querySelector('#payment').addEventListener('submit', async event => {
  event.preventDefault();
  if (saving || resetting) return;
  refreshDate();
  const entered = amount.value.trim().replace(/[૦-૯]/g, digit => '૦૧૨૩૪૫૬૭૮૯'.indexOf(digit));
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(entered) || Number(entered) <= 0) {
    message('શૂન્યથી વધુ રકમ લખો. પૈસા માટે દશાંશ પછી વધુમાં વધુ બે અંક લખો.', true);
    amount.focus();
    return;
  }
  const [rupees, fraction = ''] = entered.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  if (!pending || pending.date !== date.value || pending.paise !== paise) {
    pending = { id: crypto.randomUUID(), date: date.value, paise };
  }
  saving = true;
  submitted = true;
  save.disabled = amount.disabled = date.disabled = true;
  reset.disabled = true;
  message('સાચવી રહ્યા છીએ…');
  try {
    const response = await fetch('/api/ledger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pending)
    });
    if (!response.ok) throw new Error('Save failed');
    showLedger(await response.json());
    pending = undefined;
    amount.value = '';
    message('રકમ સાચવાઈ ગઈ.');
  } catch {
    message('રકમ સાચવાઈ હોવાની ખાતરી થઈ નથી. ફરી પ્રયાસ કરો.', true);
  } finally {
    saving = false;
    save.disabled = amount.disabled = date.disabled = false;
    reset.disabled = false;
  }
});

reset.addEventListener('click', () => {
  resetStatus.textContent = '';
  dialog.showModal();
});

dialog.addEventListener('cancel', event => {
  if (resetting) event.preventDefault();
});

confirmReset.addEventListener('click', async () => {
  if (resetting || saving) return;
  resetting = submitted = true;
  confirmReset.disabled = cancelReset.disabled = true;
  resetStatus.textContent = '';
  try {
    const response = await fetch('/api/ledger', { method: 'DELETE' });
    if (!response.ok) throw new Error('Reset failed');
    showLedger(await response.json());
    pending = undefined;
    amount.value = '';
    dialog.close();
    message('ખાતું શૂન્ય થઈ ગયું.');
  } catch {
    resetStatus.textContent = 'ખાતું શૂન્ય થયાની ખાતરી થઈ નથી. જોડાણ તપાસીને ફરી પ્રયાસ કરો.';
  } finally {
    resetting = false;
    confirmReset.disabled = cancelReset.disabled = false;
  }
});

window.addEventListener('focus', refreshDate);
setInterval(refreshDate, 30_000);
loadLedger();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(console.error);
