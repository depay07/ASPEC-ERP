const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function setup() {
    const rendered = [];
    const context = vm.createContext({
        AppState: {}, getTabTitle: x => x,
        ensureActiveSession: async () => true,
        fetchMasterData: async () => {}, closeMobileSidebar() {},
        renderSearchPanel() {},
        document: { getElementById: () => ({}), querySelectorAll: () => [] },
        DashboardModule: { render: () => rendered.push('dashboard') },
        CalendarModule: { render: async () => rendered.push('calendar') }
    });
    vm.runInContext(fs.readFileSync('js/router.js', 'utf8'), context);
    context.renderTabContent = tab => rendered.push(tab);
    context.runSearch = () => {};
    return { context, rendered };
}
test('startup opens home when no menu was selected', async () => {
    const { context: c, rendered } = setup();
    await c.switchTab('dashboard', { initial: true });
    assert.deepEqual(rendered, ['dashboard']);
});
test('late startup preserves selection even while session check is pending', async () => {
    const { context: c, rendered } = setup();
    let resolve;
    c.ensureActiveSession = () => new Promise(r => { resolve = r; });
    const selected = c.switchTab('calendar');
    await c.switchTab('dashboard', { initial: true });
    resolve(true);
    await selected;
    assert.deepEqual(rendered, ['calendar']);
});
test('late master data does not replace a newer selection', async () => {
    const { context: c, rendered } = setup();
    let resolve;
    let entered;
    const loading = new Promise(r => { entered = r; });
    c.fetchMasterData = () => new Promise(r => { resolve = r; entered(); });
    const first = c.switchTab('bookkeeping');
    await loading;
    await c.switchTab('calendar');
    resolve();
    await first;
    await c.switchTab('dashboard', { initial: true });
    assert.deepEqual(rendered, ['calendar']);
});
test('older authentication response cannot overwrite latest menu', async () => {
    const { context: c, rendered } = setup();
    let resolve;
    c.ensureActiveSession = () => new Promise(r => { resolve = r; });
    const first = c.switchTab('dashboard', { initial: true });
    c.ensureActiveSession = async () => true;
    await c.switchTab('calendar');
    resolve(true);
    await first;
    assert.deepEqual(rendered, ['calendar']);
});
