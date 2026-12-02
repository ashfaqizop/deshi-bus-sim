export interface MenuChoice { world: 'city' | 'test'; spawn?: string }
export interface MenuOptions { cityName?: string; spawns: { id: string; nameBn: string }[] }

/** "Where do you want to drive?" — Bangla world / start-point picker. */
export function showMenu(opts: MenuOptions): Promise<MenuChoice> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'auth-wrap menu-wrap';
    const city = opts.spawns.length
      ? `<h2>${opts.cityName ?? 'ঢাকা'}</h2>
         <div class="spawns">${opts.spawns.map((s) => `<button type="button" data-spawn="${s.id}">🚏 ${s.nameBn}</button>`).join('')}</div>`
      : '<p class="info">শহরের মানচিত্র এখনো তৈরি হয়নি।</p>';
    el.innerHTML = `
      <div class="auth panel menu">
        <div class="art-strip"></div>
        <h1>কোথায় চালাবেন?</h1>
        ${city}
        <h2>অনুশীলন</h2>
        <button type="button" class="practice" data-test="1">🛞 পরীক্ষা মাঠ</button>
      </div>`;
    document.body.appendChild(el);
    el.querySelectorAll<HTMLButtonElement>('[data-spawn]').forEach((b) => b.addEventListener('click', () => { el.remove(); resolve({ world: 'city', spawn: b.dataset.spawn }); }));
    el.querySelector('[data-test]')!.addEventListener('click', () => { el.remove(); resolve({ world: 'test' }); });
  });
}

/** Simple full-screen loading bar. */
export class LoadingOverlay {
  private el = document.createElement('div');
  private bar: HTMLElement;
  constructor(text: string) {
    this.el.className = 'auth-wrap loading-wrap';
    this.el.innerHTML = `<div class="auth panel loading"><div class="art-strip"></div><h1>দেশী বাস সিম</h1><p class="lead">${text}</p><div class="bar"><i></i></div></div>`;
    document.body.appendChild(this.el);
    this.bar = this.el.querySelector('.bar i')!;
  }
  progress(f: number) { this.bar.style.width = `${Math.round(Math.max(0.05, f) * 100)}%`; }
  close() { this.el.remove(); }
}
