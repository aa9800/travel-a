import { getLanguage, translate } from "./LanguageProvider";
import type { MessageKey } from "./ko";

// The API answers in Korean. Keyed by the exact API text so the English UI can show its own words;
// apps/api/test/serverMessages.test.js checks that every Korean API message is listed here.
export const serverMessagesEn: Record<string, string> = {
  // Success
  "내 일정에 저장했습니다.": "Saved to your trips.",
  "댓글을 등록했습니다.": "Comment posted.",
  "댓글을 삭제했습니다.": "Comment deleted.",
  "로그아웃되었습니다.": "Signed out.",
  "로그인에 성공했습니다.": "Signed in.",
  "경로를 내 일정으로 가져왔습니다.": "Route imported into your trips.",
  "방문 순서를 다시 반영했습니다.": "Visit order updated.",
  "비밀번호를 변경했습니다.": "Password changed.",
  "사용자 상태가 변경되었습니다.": "User status updated.",
  "새 일정이 생성되었습니다.": "New trip created.",
  "선택한 장소를 마이페이지에 저장했습니다.": "Saved the selected places to My Page.",
  "이동 수단과 출발지를 반영해 동선을 최적화했습니다.":
    "Route optimized for your transport and starting point.",
  "일정 정보가 저장되었습니다.": "Trip saved.",
  "일정을 삭제했습니다.": "Trip deleted.",
  "일정이 삭제되었습니다.": "Trip deleted.",
  "장소 정보를 수정했습니다.": "Place updated.",
  "장소를 일정에 추가했습니다.": "Place added to the trip.",
  "장소를 일정에서 삭제했습니다.": "Place removed from the trip.",
  "장소를 저장 목록에 담았습니다.": "Place saved.",
  "커뮤니티 게시글 상태가 변경되었습니다.": "Post status updated.",
  "커뮤니티 게시글을 업데이트했습니다.": "Community post updated.",
  "커뮤니티에 내 경로를 공유했습니다.": "Your route is now shared with the community.",
  "좋아요에 추가했습니다.": "Liked.",
  "좋아요를 취소했습니다.": "Like removed.",
  "경로를 보관함에 저장했습니다.": "Route bookmarked.",
  "경로 보관을 해제했습니다.": "Bookmark removed.",
  "프로필 정보를 업데이트했습니다.": "Profile updated.",
  "회원 탈퇴가 완료되었습니다.": "Your account has been deleted.",
  "회원가입이 완료되었습니다.": "Account created.",
  "영상에서 장소를 추출해 마이페이지에 저장했습니다.":
    "Extracted places from the video and saved them to My Page.",
  "영상에서 장소 후보를 찾았지만 위치 확인에 실패했습니다.":
    "Found place candidates in the video, but couldn't verify their locations.",
  "자막은 찾았지만 영상에서 위치를 확인할 수 있는 장소를 찾지 못했습니다.":
    "Captions were found, but no verified places were in them.",
  "자막을 찾지 못해 분석 결과가 비어 있습니다.":
    "No captions were found, so the analysis came back empty.",

  // Not found
  "가져올 커뮤니티 경로를 찾을 수 없습니다.": "Couldn't find the community route to import.",
  "공유할 내 일정을 찾을 수 없습니다.": "Couldn't find the trip to share.",
  "댓글을 남길 커뮤니티 경로를 찾을 수 없습니다.": "Couldn't find the route to comment on.",
  "변경할 사용자를 찾을 수 없습니다.": "Couldn't find that user.",
  "변경할 커뮤니티 게시글을 찾을 수 없습니다.": "Couldn't find that community post.",
  "삭제할 댓글을 찾을 수 없습니다.": "Couldn't find the comment to delete.",
  "삭제할 일정을 찾을 수 없습니다.": "Couldn't find the trip to delete.",
  "삭제할 장소를 찾을 수 없습니다.": "Couldn't find the place to delete.",
  "수정할 일정을 찾을 수 없습니다.": "Couldn't find the trip to edit.",
  "수정할 장소를 찾을 수 없습니다.": "Couldn't find the place to edit.",
  "일정을 찾을 수 없습니다.": "Couldn't find that trip.",
  "장소 정보를 찾을 수 없습니다.": "Couldn't find that place.",
  "장소를 추가할 일정을 찾을 수 없습니다.": "Couldn't find the trip to add the place to.",
  "재정렬할 일정을 찾을 수 없습니다.": "Couldn't find the trip to reorder.",
  "장소 목록이 변경되었습니다. 일정을 새로고침해주세요.": "The list of places changed. Reload the trip and try again.",
  "장소 목록 형식이 올바르지 않습니다.": "The list of places is invalid.",
  "저장할 AI 장소를 찾지 못했습니다.": "Couldn't find the extracted places to save.",
  "저장할 일정을 찾을 수 없습니다.": "Couldn't find the trip to save.",
  "저장할 커뮤니티 경로를 찾을 수 없습니다.": "Couldn't find the community route to save.",
  "최적화할 일정을 찾을 수 없습니다.": "Couldn't find the trip to optimize.",
  "방문 시간을 배정하지 못한 장소를 원래 일차 끝에 보관했습니다.":
    "Places that couldn't be scheduled were kept at the end of their original day.",
  "커뮤니티 경로를 찾을 수 없습니다.": "Couldn't find that community route.",
  "사용자 정보를 찾지 못했습니다.": "Couldn't find your account.",

  // Validation and access
  "공유할 일정을 선택해 주세요.": "Choose a trip to share.",
  "관리자 권한이 필요합니다.": "Admin access is required.",
  "닉네임은 최소 2자 이상이어야 합니다.": "Nicknames need at least 2 characters.",
  "닉네임을 입력해주세요.": "Enter a nickname.",
  "다시 로그인해 주세요.": "Please sign in again.",
  "댓글 내용을 입력해 주세요.": "Write a comment first.",
  "로그인이 필요합니다.": "Please sign in first.",
  "비밀번호는 최소 8자 이상이어야 합니다.": "Passwords need at least 8 characters.",
  "사용할 수 없는 계정입니다.": "This account can't be used.",
  "새 비밀번호는 최소 8자 이상이어야 합니다.": "The new password needs at least 8 characters.",
  "새 비밀번호는 현재 비밀번호와 다르게 입력해 주세요.":
    "The new password must differ from the current one.",
  "유튜브 페이지를 불러오지 못했습니다.": "Couldn't load the YouTube page.",
  "유튜브 플레이어 정보를 찾지 못했습니다.": "Couldn't read the YouTube player data.",
  "유효한 유튜브 링크를 입력해 주세요.": "Enter a valid YouTube link.",
  "이메일 또는 비밀번호가 올바르지 않습니다.": "The email or password is incorrect.",
  "이메일, 비밀번호, 닉네임은 모두 필수입니다.": "Email, password and nickname are all required.",
  "이메일과 비밀번호를 입력해주세요.": "Enter your email and password.",
  "이미 가입한 이메일입니다.": "That email is already registered.",
  "장소 이름을 입력해주세요.": "Enter a place name.",
  "장소가 없는 일정은 커뮤니티에 공유할 수 없습니다.":
    "A trip with no places can't be shared with the community.",
  "지원하지 않는 게시글 상태입니다.": "That post status isn't supported.",
  "지원하지 않는 사용자 상태입니다.": "That user status isn't supported.",
  "허용되지 않은 출처입니다.": "This request came from an origin that isn't allowed.",
  "현재 비밀번호가 올바르지 않습니다.": "The current password is incorrect.",
  "현재 비밀번호와 새 비밀번호를 모두 입력해 주세요.": "Enter both your current and new password.",
  "회원 탈퇴 처리 중 오류가 발생했습니다.": "Something went wrong while deleting your account.",
  "회원 탈퇴를 위해 현재 비밀번호를 입력해 주세요.":
    "Enter your current password to delete your account.",

  // Generic
  "서버 오류가 발생했습니다.": "Something went wrong on the server.",
  "요청을 처리할 수 없습니다.": "The request couldn't be processed.",
};

const HANGUL = /[ㄱ-ㆎ가-힣]/;

/**
 * Show an API message in the current language. Korean UI keeps the API text. English UI uses the
 * table; Korean text the table does not know falls back to `fallbackKey`, never to raw Korean.
 */
export function localizeServerMessage(message: string, fallbackKey: MessageKey) {
  if (!message.trim()) return translate(fallbackKey);
  if (getLanguage() === "ko") return message;
  const english = serverMessagesEn[message];
  if (english) return english;
  return HANGUL.test(message) ? translate(fallbackKey) : message;
}
