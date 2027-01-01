import { PASSWORD } from '../../support/server.ts';
import { Pc, Wire } from '../../support/pair.ts';
import { must, part, same } from '../lib.ts';
/** A login for selling only: made with one button, and every way out of the till is closed to it, also on a Windows PC. */
await part('till-login', async (x) => {
  const wire = await new Wire(x.s).start(); const pc = new Pc(wire); await pc.start(); const boss = pc.client(); const { code } = await x.a.ok(x.a.post('/devices/pairing')); await boss.ok(boss.post('/link/connect', { site: wire.url, code, name: 'Counter PC', auto: false })); await boss.login('owner');
  const admin = await x.open(); let till: any; const go = async (p: any, path: string) => { x.page = p; await p.goto(pc.base + path); await x.settle(); };
  try {
    await x.check('an admin makes one with a name, a username and a password', async () => {
      await go(admin, '/admin/staff'); await x.signIn('owner'); await x.btn('Add a till login').waitFor(); await x.shot('staff'); await x.btn('Add a till login').click(); await x.dialog.getByText('This login opens the till and nothing else').waitFor(); same(await x.dialog.getByLabel('Role').count(), 0, 'roles to choose from'); same(await x.axe(), [], 'accessibility problems');
      for (const c of await x.dialog.locator('input[type=checkbox]').all()) must(await c.isChecked(), 'a register was left out'); await x.dialog.getByLabel('Name', { exact: true }).fill('Counter'); await x.dialog.getByLabel('Username').fill('counter'); await x.dialog.getByLabel('First password').fill(PASSWORD); same(await x.dialog.getByLabel('First password').getAttribute('type'), 'password', 'the field at first'); await x.btn('Show password', x.dialog).click(); same(await x.dialog.getByLabel('First password').getAttribute('type'), 'text', 'the field when shown'); await x.shot('form'); same(await x.axe(), [], 'accessibility problems with the password shown'); await x.btn('Create till login', x.dialog).click(); await admin.getByText('Till login created. Sign in with the username counter.').waitFor();
      const u = (await boss.ok(boss.get('/users'))).users.find((v: any) => v.username === 'counter'); same([u.role, u.locationIds, u.registerIds.length], ['CASHIER', ['MAIN'], 2], 'the account');
    });
    await x.check('a wrong password can be looked at and put right', async () => {
      till = await x.open(); await go(till, '/'); await till.getByText('Open the till').click(); const box = till.getByLabel('Password'); const type = () => box.getAttribute('type'); await till.getByLabel('Username').fill('Counter'); await box.fill(`${PASSWORD}x`); await box.press('Enter'); await till.getByText('The username or password is not correct.').waitFor();
      same([await type(), await box.inputValue()], ['password', `${PASSWORD}x`], 'the field'); await box.focus(); await x.btn('Show password').click(); same([await type(), await till.evaluate(() => (document.activeElement as HTMLInputElement).type)], ['text', 'text'], 'the field, and what has the focus'); await x.shot('shown'); same(await x.axe(), [], 'accessibility problems'); await x.btn('Hide password').click(); same(await type(), 'password', 'the field when hidden');
      // Sent while it shows: it is hidden before the browser looks at the form.
      await x.btn('Show password').click(); await box.press('Enter'); await till.getByText('The username or password is not correct.').waitFor(); await till.waitForFunction(() => document.querySelector('input[autocomplete=current-password]')?.getAttribute('type') === 'password');
    });
    await x.check('it opens a shift and sells', async () => {
      await x.signIn('counter'); await till.getByLabel('How many 1,000.00').fill('5'); await x.btn('Open shift').click(); await x.btn('Open shift', x.dialog).click(); await till.getByTestId('scan').waitFor(); await x.scan('TOTE-STD'); await x.shot('till'); await till.keyboard.press('F9'); await x.btn(/Complete sale/).click(); await till.getByTestId('finished').waitFor(); await x.btn('Next sale').click();
    });
    await x.check('nothing on the till leads anywhere else', async () => {
      await x.btn('Menu').click(); await till.getByRole('button', { name: 'Sign out' }).waitFor(); same(await till.getByRole('button', { name: 'Back office' }).count(), 0, 'ways to the back office'); await x.shot('menu'); await till.keyboard.press('Escape');
      await till.getByTestId('link').click(); await till.getByText('unless an admin asks for it').waitFor(); same(await x.dialog.getByRole('button', { name: /website/ }).count(), 0, 'buttons for the website'); await x.shot('website'); same(await x.axe(), [], 'accessibility problems'); await x.btn('Close', x.dialog).click();
      await go(till, '/'); await till.getByText('Open the till').waitFor(); same(await till.getByText('Back office').count(), 0, 'ways to the back office at the start'); await x.shot('start');
    });
    await x.check('typing the address of the back office does not help', async () => {
      for (const path of ['/admin', '/admin/products', '/admin/reports', '/admin/settings', '/admin/staff', '/admin/pcs', '/admin/backups']) { await go(till, path); await till.getByText('This area is for admins').waitFor(); } await x.shot('refused');
      await till.getByText('Go to the till').click(); await till.getByTestId('scan').waitFor();
    });
    await x.check('the form fits a phone', async () => { x.page = admin; await admin.setViewportSize({ width: 390, height: 844 }); await x.btn('Add a till login').click(); await x.settle(); await x.shot('phone'); must(!(await x.overflow()), 'the page is wider than the phone'); });
  } finally { await pc.destroy(); await wire.stop(); }
});
