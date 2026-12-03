// Quron regression smoke test.
//
// Exercises every search/display/copy/navigation feature and asserts pass/fail.
// Run against a local server:
//   python3 -m http.server 8765 --bind 127.0.0.1 &
//   node regression-test.js
// Exits non-zero if any check fails or the console logs an error.
// Playwright is globally installed (CommonJS) at /opt/node22/lib/node_modules.

const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async () => {
  const b = await chromium.launch({headless:true});
  const errors=[]; let pass=0, fail=0;
  const pg = await (await b.newContext({viewport:{width:412,height:900}, permissions:['clipboard-read','clipboard-write']})).newPage();
  pg.on('console',m=>{if(m.type()==='error'){const t=m.text();if(!t.includes('CERT')&&!t.includes('net::'))errors.push(t);}});
  pg.on('pageerror',e=>errors.push('PE:'+e.message));
  function ok(name,cond){if(cond)pass++;else{fail++;console.log('  ❌ FAIL: '+name);}}
  async function fill(q){await pg.fill('#searchInput',q);await pg.waitForTimeout(420);}
  async function hits(){return pg.$$eval('#verseHits .result-item',e=>e.length);}
  async function grid(){return pg.$$eval('.sura-card',e=>e.map(x=>x.getAttribute('data-num')));}

  await pg.goto('http://127.0.0.1:8765/index.html',{waitUntil:'networkidle'});
  await pg.waitForTimeout(500);

  console.log('=== 1. HOME GRID ===');
  ok('114 cards', (await grid()).length===114);
  // Data integrity: the tanween-fath alif (ا after U+08F0) belongs to the same
  // word and must not be separated by a space, or it renders as a detached alif.
  const spacedTanween = await pg.evaluate(()=>{
    let n=0;
    for(const s of QD) for(const v of s.verses) if(/\u08F0[ \u00A0]+[\u0627\u0649]/.test(v.ar)) n++;
    return n;
  });
  ok('no spaced tanween alif (U+08F0 + space + ا/ى)', spacedTanween===0);

  console.log('=== 1b. QUICK START (home from data-meta.js) ===');
  const ctx2 = await b.newContext({viewport:{width:412,height:900}, serviceWorkers:'block'});
  const p2 = await ctx2.newPage();
  await p2.route('**/data.js*', r=>r.abort());
  await p2.goto('http://127.0.0.1:8765/index.html',{waitUntil:'load'});
  await p2.waitForTimeout(600);
  ok('home grid renders without the verse payload', (await p2.$$eval('.sura-card',e=>e.length))===114);
  ok('verse payload still absent', await p2.evaluate(()=>!window.QD));
  await p2.click('.sura-card[data-num="19"]');
  await p2.waitForTimeout(350);
  const sk = await p2.evaluate(()=>({title:(document.querySelector('.sura-pg-title')||{}).textContent||'', wait:!!document.querySelector('.data-wait')}));
  ok('sūra header + loading placeholder without payload', /Марям/.test(sk.title) && sk.wait);
  await ctx2.close();

  console.log('=== 1c. DEFERRED PAYLOAD (search typed while still loading) ===');
  const ctx3 = await b.newContext({viewport:{width:412,height:900}, serviceWorkers:'block'});
  const p3 = await ctx3.newPage();
  await p3.route(u=>u.pathname.endsWith('/data.js'), async r=>{await new Promise(x=>setTimeout(x,1500)); r.continue();});
  await p3.goto('http://127.0.0.1:8765/index.html',{waitUntil:'load'});
  await p3.fill('#searchInput','раҳмон');
  await p3.waitForSelector('#verseHits .data-pending',{timeout:3000});
  ok('search explains the text is still loading', true);
  await p3.waitForSelector('#verseHits .result-item',{timeout:8000});
  ok('pending search resolves once the payload lands', (await p3.$$eval('#verseHits .result-item',e=>e.length))>0);
  await ctx3.close();

  console.log('=== 2. UZBEK SEARCH ===');
  await fill('раҳмон'); ok('раҳмон finds verses', (await hits())>40);
  // snippet: match past the ~260-char card cut must still be highlighted (2:258
  // is ~989 chars with "сен" near the end). Card windows around the match.
  await fill('сен');
  const senMarks=await pg.$$eval('#verseHits .result-item',items=>items.slice(0,8).map(it=>it.querySelectorAll('.result-text mark').length));
  ok('every visible сен result highlights the word', senMarks.every(n=>n>=1));
  // page in more hits until the long verse 2:258 is rendered
  for(let k=0;k<5;k++){
    const has=await pg.evaluate(()=>[...document.querySelectorAll('#verseHits .result-label')].some(e=>/Бақара · 258/.test(e.textContent)));
    if(has)break;
    const more=await pg.$('#verseHits .hits-more');if(!more)break;
    await more.click();await pg.waitForTimeout(250);
  }
  const v258=await pg.evaluate(()=>{
    const it=[...document.querySelectorAll('#verseHits .result-item')].find(x=>/Бақара · 258/.test(x.querySelector('.result-label').textContent));
    if(!it)return null;const t=it.querySelector('.result-text');
    return {marks:t.querySelectorAll('mark').length,pre:t.textContent.trim().startsWith('…')};
  });
  ok('long verse 2:258 highlights сен via snippet', v258&&v258.marks>=1&&v258.pre);
  // match living only in the hidden "Изоҳ:" note must still be highlighted
  // (2:228 has "ҳаққи" only in its note); snippet falls back to the full text.
  await fill('ҳаққ');
  const v228=await pg.evaluate(()=>{
    const it=[...document.querySelectorAll('#verseHits .result-item')].find(x=>/Бақара · 228/.test(x.querySelector('.result-label').textContent));
    if(!it)return null;const t=it.querySelector('.result-text');
    return {marks:t.querySelectorAll('mark').length};
  });
  ok('note-only match 2:228 highlights ҳаққ', v228&&v228.marks>=1);
  // word-boundary: search hits word starts only, so "ҳаққ" matches
  // "ҳаққи"/"ҳаққингизни" but NOT the middle of "муҳаққақки" (2:269).
  const wb=await pg.evaluate(()=>{
    const labels=[...document.querySelectorAll('#verseHits .result-label')].map(e=>e.textContent);
    return {has269:labels.some(l=>/Бақара · 269/.test(l)),has188:labels.some(l=>/Бақара · 188/.test(l)),
      midMark:[...document.querySelectorAll('#verseHits mark')].some(m=>/му/i.test(m.textContent))};
  });
  ok('ҳаққ excludes mid-word муҳаққақки (2:269)', !wb.has269);
  ok('ҳаққ keeps word-start ҳаққингизни (2:188)', wb.has188);
  ok('no highlight inside a longer word', !wb.midMark);
  // Latin-typed query highlights the Cyrillic text it matched (via _tll map).
  await fill('alloh');
  const lat=await pg.$$eval('#verseHits .result-item',its=>its.slice(0,10).map(it=>it.querySelectorAll('.result-text mark').length));
  ok('Latin query alloh highlights Cyrillic results', lat.length>0&&lat.every(n=>n>=1));
  const latTxt=await pg.$eval('#verseHits .result-text mark',m=>m.textContent);
  ok('Latin highlight wraps Cyrillic Аллоҳ', /Аллоҳ/i.test(latTxt));

  console.log('=== 3. VERSE REFERENCE (single) ===');
  await fill('Бақара сураси, 25-оят');
  ok('ref card shows', (await pg.$$eval('#refHit .ref-item',e=>e.length))===1);
  ok('ref href #/2/25', (await pg.$eval('#refHit .ref-item',e=>e.getAttribute('href')))==='#/2/25');

  console.log('=== 4. MULTI REFERENCE ===');
  await fill('* Бақара 25 * Бақара 82 * Ол-и Имрон 5');
  ok('multi ref = 3', (await pg.$$eval('#refHit .ref-item',e=>e.length))===3);
  ok('copy-all shows', (await pg.$$eval('#refHit .hits-copy-all',e=>e.length))===1);

  console.log('=== 5. ARABIC SEARCH (harakat-aware) ===');
  await fill('الجَنَّة'); const jH=await hits();
  ok('الجَنَّة excludes An-Nas', !(await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent))).some(t=>/114\./.test(t)));
  await fill('الجِنّة');
  ok('الجِنّة includes An-Nas', (await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent))).some(t=>/114\./.test(t)));

  console.log('=== 5b. ARABIC HIGHLIGHT ===');
  await fill('سماعون للكذب');
  const arHits=await pg.$$eval('#verseHits .result-text-ar',e=>e.length);
  const arMarks=await pg.$$eval('#verseHits .result-text-ar mark',e=>e.length);
  ok('arabic results found', arHits>=1);
  ok('every arabic result highlights the match', arMarks>=arHits);
  // long-Arabic windowing: every visible الله result must show its match even
  // when it sits past the card cut (hlAr windows around the hit).
  await fill('الله');
  const arCov=await pg.$$eval('#verseHits .result-text-ar',els=>els.filter(e=>e.querySelectorAll('mark').length===0).length);
  ok('every الله result highlights (windowed)', arCov===0);
  // A plain-alif query matching a hamza-initial word must highlight the WHOLE
  // written word, leading hamza included (the start-reclaim skips the harakat that
  // sits between the hamza and the next consonant in voweled text). Otherwise the
  // gold mark would start at بۡصِر and leave أَ bare, splitting the cursive word.
  await fill('ابصر به');
  // The verse stores أ decomposed (alif U+0627 + combining hamza U+0654), so the
  // reclaimed mark begins with the alif, not the precomposed أ — assert the first
  // base is an alif/hamza, i.e. NOT the bare ب the un-reclaimed span would start on.
  const absrMark=await pg.$eval('#verseHits .result-text-ar mark',m=>m.textContent.trim());
  ok('ابصر به highlight includes the leading hamza (whole word)', [0x0627,0x0623,0x0622,0x0625,0x0621].indexOf(absrMark.charCodeAt(0))>=0);
  // ...but a bare query (no leading alif typed) must NOT swallow a preceding hamza.
  await fill('بصر');
  const bsrMark=await pg.$eval('#verseHits .result-text-ar mark',m=>m.textContent.trim());
  ok('بصر highlight does not grab a leading hamza', bsrMark.charAt(0)==='ب');
  // opening an arabic hit highlights the word on the detail page too
  await fill('سماعون للكذب');
  await pg.click('#verseHits .result-item'); await pg.waitForTimeout(500);
  ok('detail verse-ar highlighted', (await pg.$$eval('#suraPage .verse-ar mark',e=>e.length))>=1);
  await pg.evaluate(()=>App.goHome());await pg.waitForTimeout(200);

  console.log('=== 5c. ARABIC WORD-BOUNDARY (no cross-word matches) ===');
  // Loose Arabic normalization keeps spaces, so a query can't bridge two words.
  // ملتنا (مِلَّتِنَا "our religion") must match Аъроф 88-89 / Иброҳим 13-14 but
  // NOT the مَّ‿لَا‿تُن span of ثُمَّ لَا تُنظِرُونِ in Ҳуд 54-55.
  await fill('ملتنا');
  const mlLabels=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('ملتنا keeps real word match (Аъроф 88-89)', mlLabels.some(t=>/Аъроф · 88-89/.test(t)));
  ok('ملتنا excludes cross-word span (Ҳуд 54-55)', !mlLabels.some(t=>/Ҳуд · 54-55/.test(t)));
  const mlNoMark=await pg.$$eval('#verseHits .result-text-ar',els=>els.filter(e=>e.querySelectorAll('mark').length===0).length);
  ok('every ملتنا arabic result highlights the match', mlNoMark===0);
  // The query ends with alif, which the loose skeleton drops — the highlight must
  // still cover the trailing ا of مِلَّتِنَا, not stop at مِلَّتِنَ.
  const mlMarks=await pg.$$eval('#verseHits .result-text-ar mark',e=>e.map(m=>m.textContent));
  ok('ملتنا highlight includes the trailing alif', mlMarks.length>0&&mlMarks.every(s=>/ا/.test(s)));
  // Article alif at the start must be inside the highlight too (الجنة -> ٱلجنة).
  await fill('الجنة');
  const aljMarks=await pg.$$eval('#verseHits .result-text-ar mark',e=>e.map(m=>m.textContent).slice(0,6));
  ok('الجنة highlight includes the leading article alif', aljMarks.length>0&&aljMarks.every(s=>/^[اٱ]/.test(s)));
  // A bare-consonant query must NOT over-grab a trailing alif it never typed.
  await fill('ملت');
  const mltMarks=await pg.$$eval('#verseHits .result-text-ar mark',e=>e.map(m=>m.textContent.replace(/[ً-ْٰۖ-ۭ]/g,'')));
  ok('ملت does not over-extend onto a trailing alif', mltMarks.length>0&&mltMarks.every(s=>!/ا$/.test(s)));

  console.log('=== 5d. TA-MARBUTA IS NOT HAA ===');
  // ة and ه are distinct letters (Quran spelling is canonical), so a ة query must
  // not collide with a pronoun ه: حية (snake / تحية) must hit Тоҳа 20:20 حَيَّةٌ but
  // NOT نُوحِيهِ (Ол-и-Имрон 44) or أَحْيَاهُم (Бақара 243).
  await fill('حية');
  const tmLabels=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('حية finds the snake verse Тоҳа 20', tmLabels.some(t=>/Тоҳа · 20-оят/.test(t)));
  ok('حية excludes pronoun-haa نوحيه (Ол-и-Имрон 44)', !tmLabels.some(t=>/Имрон · 44-оят/.test(t)));
  ok('حية excludes pronoun-haa أحياهم (Бақара 243)', !tmLabels.some(t=>/Бақара · 243-оят/.test(t)));
  const tmMarks=await pg.$$eval('#verseHits .result-text-ar mark',e=>e.map(m=>m.textContent.replace(/[ً-ٟۖ-ۭ]/g,'')));
  ok('every حية highlight actually contains ة', tmMarks.length>0&&tmMarks.every(s=>/ة/.test(s)));

  console.log('=== 5e. ARABIC WORD-START (proclitic-aware) ===');
  // Arabic search anchors at word starts (allowing و/ف/ب/ك/ل + the article ال),
  // like the Uzbek search — so حية matches the word حَيَّة but NOT the tail of
  // تَحِيَّة (Нисо 86 / Нур 61 / Фурқон 75).
  await fill('حية');
  const wbLabels=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('حية matches the standalone word (Тоҳа 20)', wbLabels.some(t=>/Тоҳа · 20-оят/.test(t)));
  ok('حية does NOT match the tail of تحية (Нур 61)', !wbLabels.some(t=>/Нур · 61-оят/.test(t)));
  ok('حية does NOT match the tail of تحية (Нисо 86)', !wbLabels.some(t=>/Нисо · 86-оят/.test(t)));
  // Proclitic-prefixed words must still be found (وَ/الْ etc.), so a common word
  // like الله is not broken by the word-start anchor.
  await fill('الله'); ok('الله still finds many verses (proclitics intact)', (await hits())>50);

  console.log('=== 5f. HAMZA KEPT / ALIF DROPPED (no over-collapse) ===');
  // Hamza (أ إ آ ء, incl. the combining U+0654/U+0655 the Quran uses) is kept, so
  // أعلى ("Most High") no longer collapses to عل and matches على/عالمين/عليهم.
  await fill('أعلى');
  const aLabels=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('أعلى finds few, precise hits (<30, not ~2000)', aLabels.length>0 && aLabels.length<30);
  ok('أعلى excludes عالمين (Фотиҳа 2)', !aLabels.some(t=>/Фотиҳа · 2-оят/.test(t)));
  ok('أعلى excludes على-only (Бақара 5)', !aLabels.some(t=>/Бақара · 5-оят/.test(t)));
  // Plain alif is still dropped so dagger-alif spellings match: كِتَٰب for كتاب,
  // هَٰذَا for هذا — both common and written with a superscript alif. (hits() caps
  // at the 100-row display limit, so read the real total from the section label.)
  const total=async()=>{const t=await pg.$eval('#verseHits .section-label',e=>e.textContent).catch(()=>'');const m=t.match(/(\d+)/);return m?+m[1]:0;};
  await fill('كتاب'); ok('كتاب matches dagger-alif كِتَٰب (>100)', (await total())>100);
  await fill('هذا'); ok('هذا matches dagger-alif هَٰذَا (>100)', (await total())>100);
  await fill('مؤمن'); ok('مؤمن (waw-hamza) still matches (>100)', (await total())>100);
  // A query word the user typed with a PLAIN alif (the common no-hamza typing) must
  // still reach verse words written with a hamza (key ءبصر for أبصر). Otherwise the
  // dropped query alif + the kept verse ء block the word-start match: ابصر به → 18:26.
  await fill('ابصر به');
  const absrLbls=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('ابصر به (plain alif) finds 18:26 (Каҳф 26)', absrLbls.length===1 && absrLbls.some(t=>/Каҳф · 26-оят/.test(t)));
  await fill('ابصر'); ok('ابصر (plain alif) reaches أبصار/والأبصار hamza forms (>40)', (await hits())>40);
  // ...but the tolerance is gated to leading-alif queries: a bare key like بصر (no
  // leading alif typed) is NOT broadened, so it keeps its precise word-start hits.
  await fill('بصر'); ok('بصر (no leading alif) stays precise (<20, not broadened)', (await hits())<20);

  console.log('=== 5g. PERSIAN/URDU KEYBOARD VARIANTS ===');
  // Farsi/Urdu mobile keyboards emit Farsi yeh ی (U+06CC) for ي, keheh ک (U+06A9)
  // for ك, etc. arKbd folds them so a query typed on such a layout still matches
  // the Uthmani text — otherwise the final [^ء-ي] filter drops them (عقیم→عقم, 0 hits).
  await fill('عقيم'); const aqimAr=await hits();
  await fill('عقیم'); // same word, Farsi yeh U+06CC
  const aqimFa=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('Farsi-yeh عقیم matches Arabic-yeh عقيم (same hit count)', aqimAr>0 && aqimFa.length===aqimAr);
  ok('Farsi-yeh عقیم finds the article case (Ваз-Зориёт 41)', aqimFa.some(t=>/Ваз-Зориёт · 41-оят/.test(t)));
  await fill('کتاب'); // كتاب with keheh U+06A9
  ok('Keheh کتاب folds to ك and matches (>100)', (await total())>100);

  console.log('=== 5h. ROOT SEARCH (نحت → all conjugations) ===');
  // A verb/noun root buried behind a conjugation prefix (ينحتون / تنحتون, root نحت) is
  // missed by the word-start search; an opt-in "Ўзак бўйича қидириш" button runs an
  // unanchored substring match that surfaces every form.
  const rootBtnN=()=>pg.$$eval('#verseHits .ar-sug',es=>es.filter(e=>(e.getAttribute('onclick')||'').indexOf('arRoot')>=0).length);
  await fill('نحت');
  ok('bare root نحت → 0 default (word-start) hits', (await hits())===0);
  ok('bare root نحت → root button offered', (await rootBtnN())===1);
  await pg.click('#verseHits [onclick*="arRoot"]'); await pg.waitForTimeout(300);
  const rootLbls=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
  ok('root نحت click → 4 verses (all carving forms)', (await hits())===4);
  ok('root نحت covers Аъроф/Ҳижр/Шуъаро/Соффот',
     ['Аъроф · 74','Ҳижр · 82-83','Шуъаро · 149','Соффот · 94-95-96'].every(s=>rootLbls.some(l=>l.indexOf(s)>=0)));
  ok('root click clears stale "nothing found"', (await pg.$$eval('.no-results',e=>e.length))===0);
  // Typing the full conjugated word the user actually SEES offers the same root
  // search — the stem peels the prefix/suffix (تنحتون / ينحتون → نحت).
  const carving=['Аъроф · 74','Ҳижр · 82-83','Шуъаро · 149','Соффот · 94-95-96'];
  for(const form of ['تنحتون','ينحتون']){
    await fill(form);
    ok('full form '+form+' → root button offered', (await rootBtnN())===1);
    await pg.click('#verseHits [onclick*="arRoot"]'); await pg.waitForTimeout(300);
    const lbls=await pg.$$eval('#verseHits .result-label',e=>e.map(x=>x.textContent));
    ok('full form '+form+' root click → 4 carving verses',
       (await hits())===4 && carving.every(s=>lbls.some(l=>l.indexOf(s)>=0)));
    // Root highlight must cover the WHOLE word, not just the mid-word stem نحت —
    // a stem-only mark would break the cursive script. Every carving form ends ون.
    const rMarks=await pg.$$eval('#verseHits .result-text-ar mark',e=>e.map(m=>m.textContent.replace(/[ً-ْٰۖ-ۭ]/g,'')));
    ok('root highlight covers the whole word (ends ون, not bare نحت)',
       rMarks.length>=4 && rMarks.every(s=>/ون$/.test(s)));
  }
  await fill('تنحتون');
  ok('full form تنحتون → default search still 3 word-start hits (unchanged)', (await hits())===3);

  console.log('=== 6. ARTICLE SUGGESTION ===');
  await fill('المقام'); ok('article sug shows for real word', (await pg.$$eval('#verseHits .ar-sug',e=>e.length))>=1);
  await fill('المصصصص'); ok('article sug hidden for gibberish', (await pg.$$eval('#verseHits .ar-sug',e=>e.length))===0);

  console.log('=== 7. NO JANNAH SUGGESTION (feature removed) ===');
  await fill('жаннат');
  ok('no jannah suggestion button', (await pg.$$eval('#verseHits .jannah-sug',e=>e.length))===0);
  ok('жаннат still finds verses normally', (await hits())>0);

  console.log('=== 8. COPY MODES ===');
  await fill('Бақара сураси, 25-оят');
  await pg.click('#refHit .ref-copy'); await pg.waitForTimeout(200);
  let clip=await pg.evaluate(()=>navigator.clipboard.readText());
  ok('default copy has Arabic+ref', /[؀-ۿ]/.test(clip)&&clip.includes('25-оят'));
  // switch to ref-only
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  await pg.click('#copySeg button[data-cm="ref"]'); await pg.waitForTimeout(150);
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  await fill('Бақара сураси, 25-оят');
  await pg.click('#refHit .ref-copy'); await pg.waitForTimeout(200);
  clip=await pg.evaluate(()=>navigator.clipboard.readText());
  ok('ref-only copy = reference', clip.trim()==='Бақара сураси, 25-оят');
  // reset copy mode
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  await pg.click('#copySeg button[data-cm="both"]'); await pg.waitForTimeout(150);
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);

  console.log('=== 9. OPEN SURA + BACK PRESERVES SEARCH ===');
  await fill('раҳмон'); const before=await hits();
  await pg.click('#verseHits .result-item'); await pg.waitForTimeout(450);
  ok('sura opened', (await pg.$eval('#suraPage',e=>e.className))==='visible');
  await pg.click('#backBtn'); await pg.waitForTimeout(350);
  ok('search preserved after back', (await pg.inputValue('#searchInput'))==='раҳмон' && (await hits())===before);

  console.log('=== 10. CYRILLIC/LATIN TOGGLE ===');
  await fill('');
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  await pg.click('#scrLat'); await pg.waitForTimeout(400);
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  ok('header latin', (await pg.$eval('.logo-text',e=>e.textContent))==="Qur'on");
  ok('card1 latin', (await pg.$eval('.sura-card .card-name-cy',e=>e.textContent))==='Fotiha');
  await fill('Baqara'); ok('latin search works', (await grid()).includes('2'));
  // toggle back
  await fill('');
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  await pg.click('#scrCyr'); await pg.waitForTimeout(400);
  await pg.click('#settingsBtn'); await pg.waitForTimeout(150);
  ok('cyrillic restored', (await pg.$eval('.logo-text',e=>e.textContent))==='Қуръон');

  console.log('=== 11. THEME + FONT ===');
  await pg.click('#themeBtn'); await pg.waitForTimeout(200);
  ok('light theme', (await pg.$eval('body',e=>e.classList.contains('light'))));
  await pg.click('#themeBtn'); await pg.waitForTimeout(200);
  ok('dark theme back', !(await pg.$eval('body',e=>e.classList.contains('light'))));

  console.log('=== 12. PWA INSTALL BANNER ===');
  ok('banner hidden by default', (await pg.$eval('#install-banner',e=>e.hidden)));
  await pg.evaluate(()=>{var e=new Event('beforeinstallprompt');e.prompt=function(){};e.userChoice=Promise.resolve({});window.dispatchEvent(e);});
  await pg.waitForTimeout(200);
  ok('banner shows on beforeinstallprompt', !(await pg.$eval('#install-banner',e=>e.hidden)));
  await pg.click('#install-banner-close'); await pg.waitForTimeout(150);
  ok('banner closes + persists dismiss', (await pg.$eval('#install-banner',e=>e.hidden)) && !!(await pg.evaluate(()=>localStorage.getItem('quron_install_dismissed_at'))));
  await pg.evaluate(()=>localStorage.removeItem('quron_install_dismissed_at'));

  console.log('=== 13. NO-RESULTS GATING ===');
  await fill('فمن عفي له');
  ok('arabic-only verse match hides "nothing found"',
     (await hits())>=1 && (await pg.$$eval('#suraGrid .no-results',e=>e.length))===0);
  await fill('zzqxqx');
  ok('true miss still shows "nothing found"',
     (await pg.$$eval('#suraGrid .no-results',e=>e.length))===1 && (await hits())===0);
  await fill('');

  console.log('=== 14. SEARCH CLEAR BUTTON ===');
  ok('clear button hidden when empty', (await pg.$eval('#searchClear',e=>e.hidden)));
  await fill('раҳмон');
  ok('clear button visible with text', !(await pg.$eval('#searchClear',e=>e.hidden)));
  await pg.click('#searchClear'); await pg.waitForTimeout(300);
  ok('clear empties input, restores grid, hides button',
     (await pg.inputValue('#searchInput'))==='' && (await grid()).length===114
     && (await hits())===0 && (await pg.$eval('#searchClear',e=>e.hidden)));

  console.log('\n=== RESULT ===');
  console.log('PASS:',pass,' FAIL:',fail);
  console.log('CONSOLE ERRORS:', errors.length?JSON.stringify(errors):'none');
  await b.close();
  process.exit(fail>0||errors.length>0?1:0);
})();
