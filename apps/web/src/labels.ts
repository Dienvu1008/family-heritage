import type { HistoricalDate } from '@fh/core';

export const ROLE_LABEL: Record<string, string> = {
  CLAN_ADMIN: 'Quản trị dòng họ',
  BRANCH_MANAGER: 'Trưởng chi',
  EDITOR: 'Biên tập viên',
  CONTRIBUTOR: 'Người đóng góp',
  VIEWER: 'Người xem',
};
export const ROLE_HELP: Record<string, string> = {
  CLAN_ADMIN: 'Toàn quyền với dòng họ, kể cả cấu hình và phân quyền.',
  BRANCH_MANAGER: 'Quản lý chi được giao và các chi con: duyệt thông tin, mời và phân quyền.',
  EDITOR: 'Thêm, sửa người và quan hệ trong phạm vi được giao.',
  CONTRIBUTOR: 'Đề xuất thông tin để người có quyền duyệt.',
  VIEWER: 'Chỉ xem.',
};

export const FIELD_LABEL: Record<string, string> = {
  FULL_NAME: 'Họ tên', OTHER_NAME: 'Tên khác (tên tự, hiệu, tên thường gọi)', SEX: 'Giới tính',
  BIRTH_DATE: 'Ngày sinh', BIRTH_PLACE: 'Nơi sinh', DEATH_DATE: 'Ngày mất', DEATH_PLACE: 'Nơi mất',
  OCCUPATION: 'Nghề nghiệp', BIOGRAPHY: 'Tiểu sử', GENERATION_NUMBER: 'Đời thứ', ORDER_AMONG_SIBLINGS: 'Thứ tự trong anh chị em',
};

export const CONFIDENCE_LABEL: Record<string, string> = {
  VERIFIED: 'Đã kiểm chứng', REPORTED: 'Được kể lại / ghi chép', PENDING_VERIFICATION: 'Chờ kiểm chứng',
  UNCERTAIN: 'Chưa chắc chắn', DISPUTED: 'Có tranh chấp', UNKNOWN: 'Không rõ',
};

export const SEX_LABEL: Record<string, string> = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác', UNKNOWN: 'Chưa rõ' };

export const SUBTYPE_LABEL: Record<string, string> = {
  BIOLOGICAL: 'Ruột', ADOPTIVE: 'Nuôi', STEP: 'Kế', FOSTER: 'Đỡ đầu', UNKNOWN: 'Chưa rõ', MARRIAGE: 'Hôn nhân', PARTNERSHIP: 'Chung sống',
};

export const SOURCE_KIND_LABEL: Record<string, string> = {
  GENEALOGY_BOOK: 'Gia phả', DOCUMENT: 'Giấy tờ', CIVIL_RECORD: 'Hộ tịch', GRAVESTONE: 'Bia mộ', ORAL: 'Lời kể', PHOTO: 'Ảnh', OTHER: 'Khác',
};

/** Badge for every information state the user must be able to recognise. */
export const STATUS: Record<string, { label: string; tone: string; help: string }> = {
  PERSONAL: { label: 'Riêng tư', tone: 'private', help: 'Chỉ mình bạn thấy.' },
  PRIVATE: { label: 'Riêng tư', tone: 'private', help: 'Chỉ mình bạn thấy.' },
  SHARED: { label: 'Chia sẻ', tone: 'shared', help: 'Thành viên có quyền xem chi này đều thấy.' },
  PROPOSED: { label: 'Chờ duyệt', tone: 'pending', help: 'Đã gửi, đang chờ người có quyền duyệt.' },
  OFFICIAL: { label: 'Chính thức', tone: 'official', help: 'Đã được duyệt và công bố trong gia phả.' },
  OFFICIAL_VERIFIED: { label: 'Chính thức · đã kiểm chứng', tone: 'official', help: 'Đã duyệt và có bằng chứng kiểm chứng.' },
  DISPUTED: { label: 'Có tranh chấp', tone: 'disputed', help: 'Có thông tin khác đang được đề xuất.' },
  UNCERTAIN: { label: 'Chưa chắc chắn', tone: 'uncertain', help: 'Thông tin chưa được xác nhận.' },
  PENDING: { label: 'Chờ duyệt', tone: 'pending', help: 'Chưa có giá trị chính thức.' },
  REJECTED: { label: 'Bị từ chối', tone: 'muted', help: 'Người duyệt đã từ chối.' },
  WITHDRAWN: { label: 'Đã rút lại', tone: 'muted', help: 'Bạn đã rút đề xuất.' },
  SUPERSEDED: { label: 'Đã thay thế', tone: 'muted', help: 'Giá trị cũ, được giữ lại trong lịch sử.' },
  REPORTED: { label: 'Được kể lại', tone: 'shared', help: 'Theo ghi chép hoặc lời kể.' },
};

const Q: Record<string, string> = { EXACT: '', ABOUT: 'khoảng ', BEFORE: 'trước ', AFTER: 'sau ' };
export function formatDate(d: HistoricalDate | null | undefined): string {
  if (!d) return '';
  const parts = d.calendar === 'LUNAR'
    ? `${d.day ? `ngày ${d.day} ` : ''}${d.month ? `tháng ${d.month}${d.leap ? ' nhuận' : ''} ` : ''}năm ${d.year} (âm lịch)`
    : `${d.day ? `${d.day}/` : ''}${d.month ? `${d.month}/` : ''}${d.year}`;
  return Q[d.qualifier] + parts;
}

export function formatValue(field: string, v: any): string {
  if (!v) return '';
  if (v.date) return formatDate(v.date);
  if (v.sex) return SEX_LABEL[v.sex] ?? v.sex;
  if (v.number !== undefined) return String(v.number);
  return v.text ?? '';
}
