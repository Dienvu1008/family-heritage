/**
 * Vietnamese user-facing text shared by all clients (web, mobile, desktop).
 * Plain data and formatting functions: no UI framework, no platform API.
 * Another language = another module with the same exports.
 */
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


/** Error code -> message for non-technical users. */
export const MESSAGES: Record<string, string> = {
  unauthenticated: 'Bạn cần đăng nhập lại.',
  invalid_credentials: 'Email hoặc mật khẩu không đúng.',
  email_taken: 'Email này đã được đăng ký.',
  forbidden: 'Bạn không có quyền thực hiện việc này.',
  not_found: 'Không tìm thấy, hoặc bạn không có quyền xem.',
  validation_failed: 'Thông tin nhập chưa hợp lệ. Vui lòng kiểm tra lại.',
  rate_limited: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
  relationship_cycle: 'Không thể thêm: một người không thể là tổ tiên của chính mình.',
  self_relationship: 'Không thể nối một người với chính họ.',
  duplicate_relationship: 'Quan hệ này đã tồn tại.',
  too_many_biological_parents: 'Một người chỉ có tối đa hai cha mẹ ruột. Hãy chọn loại quan hệ khác (nuôi, kế...).',
  private_person_in_relationship: 'Không thể nối với hồ sơ riêng tư. Hãy chia sẻ hồ sơ trước.',
  person_is_private: 'Hồ sơ này đang ở chế độ riêng tư.',
  invalid_date: 'Ngày tháng không tồn tại hoặc không hợp lệ.',
  last_clan_admin: 'Dòng họ phải còn ít nhất một quản trị viên.',
  invitation_used: 'Lời mời này đã được sử dụng.',
  invitation_expired: 'Lời mời đã hết hạn.',
  invitation_revoked: 'Lời mời đã bị thu hồi.',
  invitation_declined: 'Lời mời đã bị từ chối.',
  invitation_not_found: 'Lời mời không tồn tại.',
  inviter_lost_authority: 'Người mời không còn quyền mời bạn. Hãy xin lời mời mới.',
  email_mismatch: 'Lời mời này dành cho một địa chỉ email khác.',
  unsupported_media_type: 'Loại tệp không được hỗ trợ. Hãy dùng ảnh, PDF, âm thanh hoặc video.',
  no_official_death_date: 'Chưa có ngày mất chính thức để tính ngày giỗ.',
  death_date_not_exact: 'Cần ngày mất chính xác (đủ ngày, tháng) để tính ngày giỗ.',
  reset_token_invalid: 'Liên kết đặt lại mật khẩu không còn hiệu lực.',
  illegal_transition: 'Không thể chuyển trạng thái này.',
  already_linked: 'Hồ sơ hoặc tài khoản đã được liên kết.',
  verified_account_not_found: 'Không có tài khoản nào đã xác nhận email này. Hãy gửi lời mời thay vì giao quyền trực tiếp.',
  email_not_verified: 'Bạn cần xác nhận địa chỉ email trước khi nhận lời mời này.',
  verification_token_invalid: 'Liên kết xác nhận không còn hiệu lực. Hãy yêu cầu gửi lại.',
  relationship_conflict: 'Không thể thêm quan hệ này (trùng hoặc mâu thuẫn với quan hệ đã có).',
  conflict: 'Dữ liệu vừa được người khác thay đổi. Hãy tải lại trang và thử lại.',
  csrf_check_failed: 'Phiên làm việc không hợp lệ. Hãy tải lại trang.',
  network_error: 'Không kết nối được máy chủ. Kiểm tra mạng và thử lại.',
  client_upgrade_required: 'Ứng dụng đã cũ. Hãy cập nhật lên phiên bản mới.',
  mfa_challenge_invalid: 'Phiên đăng nhập đã hết hạn hoặc nhập sai quá nhiều lần. Hãy đăng nhập lại.',
  invalid_mfa_code: 'Mã xác thực không đúng hoặc đã được dùng.',
  mfa_step_up_required: 'Thao tác này cần xác nhận bằng mã xác thực hai bước.',
  mfa_required_by_clan: 'Dòng họ yêu cầu quản trị viên bật xác thực hai bước (vào Tài khoản để bật).',
  mfa_not_enabled: 'Bạn chưa bật xác thực hai bước.',
  mfa_already_enabled: 'Xác thực hai bước đã được bật.',
  mfa_needed_to_require: 'Hãy tự bật xác thực hai bước trước khi bắt buộc cho quản trị viên.',
  invalid_password: 'Mật khẩu không đúng.',
  storage_unavailable: 'Kho lưu trữ tệp tạm thời không hoạt động. Vui lòng thử lại sau.',
  storage_quota_exceeded: 'Dòng họ đã dùng hết dung lượng lưu trữ. Hãy liên hệ quản trị viên.',
  deletion_blocked: 'Chưa thể xoá tài khoản. Xem các việc cần làm trước bên dưới.',
  deletion_already_requested: 'Bạn đã gửi yêu cầu xoá tài khoản.',
  gedcom_unsupported_encoding: 'Tệp dùng bảng mã không hỗ trợ (ANSEL). Hãy xuất lại tệp GEDCOM dạng UTF-8.',
  gedcom_not_gedcom: 'Đây không phải tệp GEDCOM hợp lệ.',
  gedcom_too_large: 'Tệp quá lớn (tối đa 50.000 người).',
  invalid_merge_target: 'Không thể gộp vào người đã chọn.',
  snapshot_too_large: 'Chi này quá lớn để tải về. Hãy chọn một chi nhỏ hơn.',
  internal_error: 'Đã có lỗi hệ thống. Vui lòng thử lại.',
};

export function messageFor(code: string, fallback?: string): string {
  return MESSAGES[code] ?? fallback ?? MESSAGES.internal_error!;
}
