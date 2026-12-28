
// Test-only interaction in the control center. Use the actual recognized span and the production Words form.
(() => {
  let done = false;
  const check = async () => {
    if (done || (await api.words('list')).words.some(item=>item.word === 'Kristófer')) return;
    if (!(await api.list(0))[0]?.text?.match(/ask (.+?) about/i)) return;
    done = true;
    navigate('history');
    for(let i=0;i<80;i++) {
      await wait(100);
      const article = document.querySelector('#entries article');
      const p = article?.querySelector('p');
      const match = p?.textContent.match(/ask (.+?) about/i);
      if (!match) continue;
      const at = p.textContent.indexOf(match[1]);
      const range = document.createRange();
      range.setStart(p.firstChild,at); range.setEnd(p.firstChild,at+match[1].length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      const fix = article.querySelector('.history-fix');
      fix.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); fix.click();
      if ($('words-heard').value !== match[1]) throw new Error('History selection was lost');
      $('words-word').value='Kristófer';
      $('words-word').dispatchEvent(new Event('input',{bubbles:true}));
      await wait(300);
      $('words-form').requestSubmit();
      if (!$('fix-copy')) {
        // Published build. Add the term through the existing Words screen. No
        // new controls, delivery counters or companion refresh on this build.
        for (let j = 0; j < 50 && $('words-word').value; j++) await wait(100);
        $('words-word').value='NorthStar';
        $('words-form').requestSubmit();
        return;
      }
      for (let j = 0; j < 50 && $('fix-copy').hidden; j++) await wait(100);
      if ($('fix-copy').hidden || !$('fix-preview').textContent.includes('Kristófer about the NorthStar')) throw new Error('No matching correction preview');
      $('fix-copy').click();
      await wait(600);
      return;
    }
  };
  api.onNavigate(() => { setTimeout(()=>void check(),500); });
})();
