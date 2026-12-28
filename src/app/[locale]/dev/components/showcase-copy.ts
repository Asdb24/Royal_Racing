import type { Locale } from '@/i18n/routing';

export interface ShowcaseCopy {
  title: string;
  intro: string;
  silkHeading: string;
  silkPaleNote: string;
  courseHeading: string;
  courseOvalLeft: string;
  courseOvalRight: string;
  courseDual: string;
  courseStraight: string;
  courseMini: string;
  tagsHeading: string;
  properNameHeading: string;
  properInline: string;
  properStacked: string;
  properNoJa: string;
  formattersHeading: string;
  fmtDate: string;
  fmtTokyoToViewer: string;
  fmtLouisvilleToViewer: string;
  fmtDistanceUs: string;
  fmtDistanceJp: string;
  fmtMoneyUsd: string;
  fmtMoneyJpy: string;
  fmtNumber: string;
  termHeading: string;
  termSampleBefore: string;
  termSampleMid1: string;
  termSampleMid2: string;
  termSampleEnd: string;
  filterHeading: string;
  filterCountry: string;
  filterGrade: string;
  filterSearch: string;
  filterSearchPlaceholder: string;
  filterLegendOnly: string;
  filterUs: string;
  filterJp: string;
  paginationHeading: string;
  paginationFirst: string;
  paginationMid: string;
  paginationLast: string;
  emptyHeading: string;
  emptyTitle: string;
  emptyBody: string;
  emptyAction: string;
  emptySecondary: string;
  sourceHeading: string;
  standDetailBend: string;
  standDetailMain: string;
  standDetailFinish: string;
  standDetailStanding: string;
}

export const SHOWCASE_COPY: Record<Locale, ShowcaseCopy> = {
  en: {
    title: 'Shared UI components',
    intro: 'Internal development showcase of all shared Stage 1 components, states, and formatters. Returns 404 in production.',
    silkHeading: 'Silk (4 patterns, pale-on-paper outline)',
    silkPaleNote: 'All-white and pale silks keep a crisp ink border so they stay visible on warm paper.',
    courseHeading: 'Course diagrams',
    courseOvalLeft: 'Oval left-handed dirt with stand links (Churchill Downs style)',
    courseOvalRight: 'Oval right-handed turf (Nakayama style)',
    courseDual: 'Dual surface turf and dirt with jump markers',
    courseStraight: 'Straight course (Obihiro Ban’ei)',
    courseMini: 'Mini cards',
    tagsHeading: 'GradeTag and TentativeTag',
    properNameHeading: 'ProperName',
    properInline: 'Inline with Japanese',
    properStacked: 'Stacked with Japanese',
    properNoJa: 'Without Japanese name',
    formattersHeading: 'Pure formatters',
    fmtDate: 'Race date',
    fmtTokyoToViewer: 'Tokyo 15:40 JST (DST aware)',
    fmtLouisvilleToViewer: 'Louisville 18:57 EDT (midnight wrap)',
    fmtDistanceUs: 'US distance',
    fmtDistanceJp: 'JP distance',
    fmtMoneyUsd: 'USD money',
    fmtMoneyJpy: 'JPY money',
    fmtNumber: 'Number',
    termHeading: 'Term (inline explanation, no hover required)',
    termSampleBefore: 'A major ',
    termSampleMid1: ' race on ',
    termSampleMid2: ' over 10 ',
    termSampleEnd: ' sits above ',
    filterHeading: 'FilterForm (plain GET, no JS required)',
    filterCountry: 'Country',
    filterGrade: 'Grade',
    filterSearch: 'Search',
    filterSearchPlaceholder: 'e.g. Tokyo Yushun',
    filterLegendOnly: 'Legends only',
    filterUs: 'United States',
    filterJp: 'Japan',
    paginationHeading: 'Pagination (regular links)',
    paginationFirst: 'First page (1 of 20)',
    paginationMid: 'Middle page (10 of 20, keeps filters)',
    paginationLast: 'Last page (20 of 20)',
    emptyHeading: 'EmptyState',
    emptyTitle: 'No matching races',
    emptyBody: 'Clear your filters to browse the full calendar.',
    emptyAction: 'Clear filters',
    emptySecondary: 'Home',
    sourceHeading: 'SourceLink',
    standDetailBend: 'Final turn view',
    standDetailMain: 'Full course view',
    standDetailFinish: 'Winning post',
    standDetailStanding: 'Along the rail',
  },
  ja: {
    title: '共通UIコンポーネント一覧',
    intro: 'フェーズ1で使う共通コンポーネント、各状態、整形関数の開発用確認ページです。本番環境では404を返します。',
    silkHeading: 'Silk（4柄・淡色の枠線表示）',
    silkPaleNote: '白や淡い色の勝負服でも紙面で見分けられるよう、濃いインクの輪郭線を付けています。',
    courseHeading: 'Course（コース図）',
    courseOvalLeft: '左回りダート・スタンドリンク付き（チャーチルダウンズ型）',
    courseOvalRight: '右回り芝（中山型）',
    courseDual: '芝・ダート併設・障害マーク付き',
    courseStraight: '直線コース（帯広・ばんえい）',
    courseMini: 'ミニ表示',
    tagsHeading: 'GradeTag・TentativeTag',
    properNameHeading: 'ProperName（固有名表示）',
    properInline: '日本語名を優先',
    properStacked: '縦並び指定',
    properNoJa: '日本語名なし（英語フォールバック）',
    formattersHeading: '日付・距離・金額の整形',
    fmtDate: '開催日',
    fmtTokyoToViewer: '東京 15:40（日本時間）',
    fmtLouisvilleToViewer: 'ルイビル 18:57 EDT（翌日表示）',
    fmtDistanceUs: 'アメリカ距離',
    fmtDistanceJp: '日本距離',
    fmtMoneyUsd: '米ドル',
    fmtMoneyJpy: '日本円',
    fmtNumber: '数値',
    termHeading: 'Term（その場で開く用語解説）',
    termSampleBefore: '芝の主要',
    termSampleMid1: '競走は',
    termSampleMid2: 'で10',
    termSampleEnd: 'などの表記を使い、',
    filterHeading: 'FilterForm（GET送信・JS不要）',
    filterCountry: '国',
    filterGrade: '格付け',
    filterSearch: '検索',
    filterSearchPlaceholder: '例：日本ダービー',
    filterLegendOnly: '名馬のみ',
    filterUs: 'アメリカ',
    filterJp: '日本',
    paginationHeading: 'Pagination（通常リンク）',
    paginationFirst: '先頭ページ（1 / 20）',
    paginationMid: '中間ページ（10 / 20・絞り込み保持）',
    paginationLast: '最終ページ（20 / 20）',
    emptyHeading: 'EmptyState（空状態）',
    emptyTitle: '該当するレースがありません',
    emptyBody: '条件をリセットすると全日程を表示できます。',
    emptyAction: '条件をリセット',
    emptySecondary: 'トップ',
    sourceHeading: 'SourceLink（出典リンク）',
    standDetailBend: '最終コーナー付近',
    standDetailMain: 'コース全体を一望',
    standDetailFinish: 'ゴール板の正面',
    standDetailStanding: 'ラチ沿いで観戦',
  },
  vi: {
    title: 'Thành phần giao diện dùng chung',
    intro: 'Trang mẫu nội bộ để kiểm tra mọi component dùng chung ở giai đoạn 1. Bản production trả về 404.',
    silkHeading: 'Silk (4 hoa văn, viền rõ trên nền giấy)',
    silkPaleNote: 'Áo màu trắng hoặc màu nhạt vẫn có viền mực rõ để dễ nhận ra trên nền giấy.',
    courseHeading: 'Course (sơ đồ đường đua)',
    courseOvalLeft: 'Hình bầu dục chạy trái, sân cát, kèm liên kết khán đài',
    courseOvalRight: 'Hình bầu dục chạy phải, sân cỏ',
    courseDual: 'Hai mặt sân cỏ và cát kèm dấu nhảy rào',
    courseStraight: 'Đường thẳng (Obihiro kéo xe)',
    courseMini: 'Cỡ nhỏ (mini)',
    tagsHeading: 'GradeTag và TentativeTag',
    properNameHeading: 'ProperName (tên riêng)',
    properInline: 'Nằm cùng dòng kèm tên Nhật',
    properStacked: 'Xếp dọc kèm tên Nhật',
    properNoJa: 'Không có tên Nhật',
    formattersHeading: 'Hàm định dạng thuần',
    fmtDate: 'Ngày đua',
    fmtTokyoToViewer: 'Tokyo 15:40 JST (đổi giờ mùa hè)',
    fmtLouisvilleToViewer: 'Louisville 18:57 EDT (sang hôm sau)',
    fmtDistanceUs: 'Cự ly Mỹ',
    fmtDistanceJp: 'Cự ly Nhật',
    fmtMoneyUsd: 'Tiền USD',
    fmtMoneyJpy: 'Tiền JPY',
    fmtNumber: 'Số',
    termHeading: 'Term (giải thích ngay tại chỗ, không cần rê chuột)',
    termSampleBefore: 'Một giải ',
    termSampleMid1: ' trên ',
    termSampleMid2: ' dài 10 ',
    termSampleEnd: ' xếp trên giải ',
    filterHeading: 'FilterForm (form GET, không cần JS)',
    filterCountry: 'Quốc gia',
    filterGrade: 'Hạng giải',
    filterSearch: 'Tìm kiếm',
    filterSearchPlaceholder: 'Ví dụ: Tokyo Yushun',
    filterLegendOnly: 'Chỉ huyền thoại',
    filterUs: 'Mỹ',
    filterJp: 'Nhật Bản',
    paginationHeading: 'Pagination (liên kết thường)',
    paginationFirst: 'Trang đầu (1 / 20)',
    paginationMid: 'Trang giữa (10 / 20, giữ bộ lọc)',
    paginationLast: 'Trang cuối (20 / 20)',
    emptyHeading: 'EmptyState (trạng thái trống)',
    emptyTitle: 'Không có giải phù hợp',
    emptyBody: 'Xoá bộ lọc để xem lại toàn bộ lịch mùa giải.',
    emptyAction: 'Xoá bộ lọc',
    emptySecondary: 'Trang chủ',
    sourceHeading: 'SourceLink (liên kết nguồn)',
    standDetailBend: 'Xem khúc cua cuối',
    standDetailMain: 'Nhìn toàn bộ đường đua',
    standDetailFinish: 'Ngay trước vạch đích',
    standDetailStanding: 'Đứng dọc đường rào',
  },
};
