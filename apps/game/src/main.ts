import '@fontsource/baloo-da-2/bengali-600.css';
import '@fontsource/baloo-da-2/bengali-800.css';
import '@fontsource/baloo-da-2/latin-800.css';
import '@fontsource/noto-sans-bengali/bengali-400.css';
import '@fontsource/noto-sans-bengali/bengali-600.css';
import '@fontsource/noto-sans-bengali/bengali-700.css';
import '@fontsource/noto-sans-bengali/latin-400.css';
import '@fontsource/noto-serif-bengali/bengali-700.css';
import './style.css';
import { Game } from './game/Game';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
ui.innerHTML = '<div class="help-wrap"><div class="help panel" style="text-align:center;padding:30px"><h1>দেশী বাস সিম</h1><p>লোড হচ্ছে…</p></div></div>';

Game.create(canvas, ui).catch((err) => {
  console.error(err);
  ui.innerHTML = `<div class="help-wrap"><div class="help panel" style="padding:30px"><h1>সমস্যা হয়েছে</h1><pre>${String(err)}</pre></div></div>`;
});
