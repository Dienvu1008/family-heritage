import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Automated accessibility scan (axe-core, WCAG 2.1 A/AA rules) of the main screens. Automated rules
// catch only part of WCAG; keyboard and screen-reader checks remain manual (docs/testing/strategy.md).
const run = Date.now().toString(36);

async function scan(page: Page, screen: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = r.violations.map(v => `${v.id} (${v.impact}): ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(', ')}`);
  expect(summary, `axe violations on ${screen}`).toEqual([]);
}

test('main screens have no automatically detectable WCAG 2.1 AA violations', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
  await scan(page, 'sign in');

  await page.getByRole('link', { name: 'Đăng ký' }).click();
  await scan(page, 'register');
  await page.getByLabel('Tên hiển thị').fill('Người Kiểm Tra');
  await page.getByLabel('Email').fill(`a11y.${run}@example.test`);
  await page.getByLabel(/Mật khẩu/).fill('correct horse battery');
  await page.getByRole('button', { name: 'Đăng ký' }).click();
  await expect(page.getByLabel('Tên dòng họ')).toBeVisible();
  await scan(page, 'clan list');

  await page.getByLabel('Tên dòng họ').fill('Họ Kiểm Tra');
  await page.getByRole('button', { name: 'Tạo', exact: true }).click();
  await expect(page.getByLabel('Họ và tên')).toBeVisible();
  await scan(page, 'clan');

  await page.getByLabel('Họ và tên').fill('Cụ Kiểm Tra');
  await page.getByRole('button', { name: 'Thêm', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cụ Kiểm Tra' })).toBeVisible();
  await scan(page, 'person');

  await page.getByRole('link', { name: 'Thành viên' }).click();
  await expect(page.getByRole('button', { name: 'Tải về', exact: true })).toBeVisible();
  await scan(page, 'members and governance');

  await page.getByRole('link', { name: 'Người Kiểm Tra' }).click();
  await expect(page.getByRole('heading', { name: /Tài khoản/ }).first()).toBeVisible();
  await scan(page, 'account');

  await page.goto('/#/offline');
  await scan(page, 'offline list');
});
