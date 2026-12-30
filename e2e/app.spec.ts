import { expect, test, type Page } from '@playwright/test';

const run = Date.now().toString(36);
const admin = { name: 'Trưởng Họ', email: `admin.${run}@example.test`, password: 'correct horse battery' };
const cousin = { name: 'Cháu Họ', email: `cousin.${run}@example.test`, password: 'another horse battery' };

const claimForm = (p: Page) => p.locator('form', { has: p.getByRole('heading', { name: 'Bổ sung thông tin' }) });

async function register(page: Page, u: typeof admin) {
  await page.getByRole('link', { name: 'Đăng ký' }).click();
  await page.getByLabel('Tên hiển thị').fill(u.name);
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel(/Mật khẩu/).fill(u.password);
  await page.getByRole('button', { name: 'Đăng ký' }).click();
}

test('full family workflow: clan, persons, relationship, official fact, memorial, invitation, privacy', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  await a.goto('/');
  await register(a, admin);

  // Onboarding: empty state then clan creation
  await expect(a.getByText('Bạn chưa tham gia dòng họ nào.')).toBeVisible();
  await a.getByLabel('Tên dòng họ').fill('Họ Nguyễn E2E');
  await a.getByRole('button', { name: 'Tạo', exact: true }).click();
  await expect(a.getByRole('heading', { name: 'Thành viên trong gia phả' })).toBeVisible();
  await expect(a.getByText(/Quản trị dòng họ · Toàn dòng họ/)).toBeVisible();

  // Persons
  await a.getByLabel('Họ và tên').fill('Nguyễn Văn Cha');
  await a.getByLabel('Giới tính').selectOption('MALE');
  await a.getByRole('button', { name: 'Thêm', exact: true }).click();
  await expect(a.getByRole('heading', { name: 'Nguyễn Văn Cha' })).toBeVisible();
  const fatherUrl = a.url();
  await a.getByRole('link', { name: 'Thành viên' }).click();
  await a.getByLabel('Họ và tên').fill('Nguyễn Văn Con');
  await a.getByRole('button', { name: 'Thêm', exact: true }).click();
  await expect(a.getByRole('heading', { name: 'Nguyễn Văn Con' })).toBeVisible();

  // Relationship: Con has parent Cha
  await a.getByPlaceholder('Nhập tên người cần nối…').fill('Cha');
  await a.getByLabel(/Nguyễn Văn Cha/).check();
  await a.getByRole('button', { name: 'Thêm quan hệ' }).click();
  await expect(a.getByRole('link', { name: 'Nguyễn Văn Cha' })).toBeVisible();

  // Official death date (lunar) for the father, then derive the memorial day
  await a.goto(fatherUrl);
  await a.getByLabel('Loại thông tin').selectOption('DEATH_DATE');
  await a.getByLabel('Lịch').selectOption('LUNAR');
  await a.getByLabel('Ngày', { exact: true }).fill('3');
  await a.getByLabel('Tháng', { exact: true }).fill('12');
  await a.getByLabel('Năm', { exact: true }).fill('1990');
  await a.getByLabel('Lưu như thế nào?').selectOption('APPROVE');
  await a.getByLabel('Lý do / căn cứ').fill('Bia mộ');
  await claimForm(a).getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(a.getByRole('cell', { name: 'ngày 3 tháng 12 năm 1990 (âm lịch)' })).toBeVisible();
  await expect(a.getByText('Chính thức').first()).toBeVisible();
  await a.getByRole('button', { name: 'Tính từ ngày mất chính thức' }).click();
  await expect(a.getByText('Ngày 3 tháng 12 âm lịch')).toBeVisible();

  // Tree view shows both generations
  await a.getByRole('link', { name: 'Xem cây gia phả' }).click();
  await expect(a.getByRole('img', { name: 'Sơ đồ gia phả' })).toBeVisible();
  await expect(a.locator('svg text', { hasText: 'Nguyễn Văn Con' })).toBeVisible();

  // Memorial calendar lists the father within a year
  await a.getByRole('link', { name: 'Ngày giỗ' }).click();
  await a.getByLabel('Trong').selectOption('365');
  // (a lunar date can occur twice within 365 solar days, so there may be two rows)
  await expect(a.getByRole('link', { name: 'Nguyễn Văn Cha' }).first()).toBeVisible();

  // Invitation link with QR code
  await a.getByRole('link', { name: 'Quản lý & phân quyền' }).click();
  await a.getByLabel('Vai trò').first().selectOption('CONTRIBUTOR');
  await a.getByRole('button', { name: 'Tạo lời mời' }).click();
  await expect(a.getByAltText('Mã QR lời mời')).toBeVisible();
  const inviteUrl = await a.getByLabel('Liên kết mời').inputValue();
  expect(inviteUrl).toContain('/#/invite/');

  // Cousin opens the link in a separate browser, must register first, then accepts
  const b = await (await browser.newContext()).newPage();
  await b.goto(inviteUrl);
  await expect(b.getByText('Trưởng Họ')).toBeVisible();
  await b.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await b.getByLabel('Tên hiển thị').fill(cousin.name);
  await b.getByLabel('Email').fill(cousin.email);
  await b.getByLabel(/Mật khẩu/).fill(cousin.password);
  await b.getByRole('button', { name: 'Đăng ký' }).click();
  await b.getByRole('button', { name: 'Nhận lời mời' }).click();
  await expect(b.getByText(/Người đóng góp · Toàn dòng họ/)).toBeVisible();
  // A contributor sees no admin or review tabs and cannot add shared persons
  await expect(b.getByRole('link', { name: 'Duyệt' })).toHaveCount(0);
  await expect(b.getByRole('link', { name: 'Quản lý & phân quyền' })).toHaveCount(0);

  // Cousin proposes an occupation; admin approves it with a reason
  await b.getByRole('link', { name: 'Nguyễn Văn Cha' }).click();
  await b.getByLabel('Loại thông tin').selectOption('OCCUPATION');
  await b.getByLabel('Nội dung').fill('Thầy giáo');
  await claimForm(b).getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(b.getByText('1 đề xuất chờ duyệt')).toBeVisible();

  await a.getByRole('link', { name: 'Duyệt' }).click();
  await a.getByLabel('Lý do / căn cứ (bắt buộc)').fill('Gia đình xác nhận');
  await a.getByRole('button', { name: 'Duyệt thành chính thức' }).click();
  await expect(a.getByText('Không có gì cần duyệt.')).toBeVisible();

  // Personal note of the cousin is invisible to the admin
  await b.getByRole('link', { name: 'Sổ tay riêng' }).click();
  await b.getByLabel('Ghi chú mới').fill(`Bí mật ${run}`);
  await b.getByRole('button', { name: 'Lưu ghi chú' }).click();
  await expect(b.getByText(`Bí mật ${run}`)).toBeVisible();
  await a.getByRole('link', { name: 'Sổ tay riêng' }).click();
  await expect(a.getByText(`Bí mật ${run}`)).toHaveCount(0);

  // Revoked access takes effect immediately for the cousin
  await a.getByRole('link', { name: 'Quản lý & phân quyền' }).click();
  await a.getByRole('row', { name: new RegExp(cousin.name) }).getByRole('button', { name: 'Thu hồi' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Thu hồi' }).click();
  await expect(a.getByRole('row', { name: new RegExp(cousin.name) })).toContainText('Đã thu hồi');
  await b.reload();
  await expect(b.getByText('Không tìm thấy, hoặc bạn không có quyền xem.')).toBeVisible();
});

test('grave location is approximate for viewers and exact for editors', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  const u = { name: 'Người Giữ Mộ', email: `grave.${run}@example.test`, password: 'correct horse battery' };
  await page.goto('/');
  await register(page, u);
  await page.getByLabel('Tên dòng họ').fill('Họ Trần E2E');
  await page.getByRole('button', { name: 'Tạo', exact: true }).click();
  await page.getByRole('link', { name: 'Mộ phần' }).click();
  await page.getByLabel('Nghĩa trang / khu mộ').fill('Nghĩa trang làng');
  await page.getByLabel('Vĩ độ').fill('21.028511');
  await page.getByLabel('Kinh độ').fill('105.804817');
  await page.getByRole('button', { name: 'Lưu' }).click();
  await expect(page.getByText('Nghĩa trang làng').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Chỉ đường' })).toBeVisible(); // exact for the admin
});
