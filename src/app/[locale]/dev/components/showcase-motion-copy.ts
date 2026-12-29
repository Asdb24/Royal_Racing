import type { Locale } from '@/i18n/routing';

export interface MotionShowcaseCopy {
  sectionHeading: string;
  sectionIntro: string;
  splitLabel: string;
  splitLines: readonly string[];
  revealRiseHeading: string;
  revealRiseBody: string;
  revealDrawHeading: string;
  revealDrawBody: string;
  revealSettleHeading: string;
  revealSettleBody: string;
  staggerHeading: string;
  staggerItems: readonly string[];
  countUpHeading: string;
  statDistanceLabel: string;
  statDistanceSuffix: string;
  statYearLabel: string;
  statYearSuffix: string;
  statCrowdLabel: string;
  statCrowdSuffix: string;
  parallaxHeading: string;
  parallaxBody: string;
  parallaxCaption: string;
  sceneHeading: string;
  sceneLabel: string;
  sceneOverview: string;
  courseLabel: string;
  standBendName: string;
  standBendSentence: string;
  standMainName: string;
  standMainSentence: string;
  standFinishName: string;
  standFinishSentence: string;
  standStandingName: string;
  standStandingSentence: string;
}

export const MOTION_SHOWCASE_COPY: Record<Locale, MotionShowcaseCopy> = {
  en: {
    sectionHeading: 'Scroll motion system',
    sectionIntro:
      'CSS-first scroll-driven choreography inspired by hardware restraint: quiet, reversible, and immediately static when motion is turned off.',
    splitLabel: 'SplitHeading (continuous accessible name)',
    splitLines: ['Every race day,', 'mapped to the rail.'],
    revealRiseHeading: 'Reveal: rise',
    revealRiseBody: 'Editorial text settles up 24px as it enters view and stays legible when scrolling back.',
    revealDrawHeading: 'Reveal: draw',
    revealDrawBody: 'Hairline rules and track rails draw themselves along the scroll path.',
    revealSettleHeading: 'Reveal: settle',
    revealSettleBody: 'Large course diagrams ease from 1.06 down to 1.00 without layout shift.',
    staggerHeading: 'Reveal: stagger (max 6 items, 50ms cadence)',
    staggerItems: [
      'Race days & schedules',
      'Top-down course diagram',
      'Stand & sightline guide',
      'Numbered seat map',
      'Verified ticket QR',
      'Bilingual history notes',
    ],
    countUpHeading: 'CountUp (screen readers hear final figure immediately)',
    statDistanceLabel: 'Tokyo Yushun distance',
    statDistanceSuffix: ' m',
    statYearLabel: 'Tokyo Racecourse opened',
    statYearSuffix: '',
    statCrowdLabel: 'Single-day attendance record',
    statCrowdSuffix: '',
    parallaxHeading: 'Parallax (decorative only, max 40px)',
    parallaxBody: 'Subtle counter-drift adds depth to editorial diagrams without competing with body copy.',
    parallaxCaption: 'Illustrative track mark',
    sceneHeading: 'Four stands along the homestretch',
    sceneLabel: 'Course zoom and stand highlight sequence',
    sceneOverview: 'Scroll slowly to pull back over the course, then illuminate each stand and demo price in order.',
    courseLabel: 'Top-down left-handed turf course with four homestretch stands',
    standBendName: 'Bend stand',
    standBendSentence: 'Close to the final turn where the field fans out.',
    standMainName: 'Main stand',
    standMainSentence: 'Elevated sightline across the full oval and backstretch.',
    standFinishName: 'Finish stand',
    standFinishSentence: 'Directly opposite the winning post for close finishes.',
    standStandingName: 'Standing',
    standStandingSentence: 'Open rail-side apron right along the homestretch.',
  },
  ja: {
    sectionHeading: 'スクロールモーション',
    sectionIntro:
      'CSSのscroll-driven animationsを軸に、控えめで手触りのある動きをまとめました。動きを止めると即座に静止表示へ切り替わります。',
    splitLabel: 'SplitHeading（読み上げは一文のまま）',
    splitLines: ['すべての開催日を、', 'コース図からひらく。'],
    revealRiseHeading: 'Reveal：rise（文字）',
    revealRiseBody: '視界に入るときに24pxだけ静かに持ち上がり、戻って読むときもちらつきません。',
    revealDrawHeading: 'Reveal：draw（線・ラチ）',
    revealDrawBody: '罫線と白いラチのラインが、スクロールに合わせてなめらかに描かれます。',
    revealSettleHeading: 'Reveal：settle（大きな図）',
    revealSettleBody: 'コース図を1.06倍から等倍へ静かに収め、レイアウトの揺れを防ぎます。',
    staggerHeading: 'Reveal：stagger（最大6件・50ms間隔）',
    staggerItems: [
      '開催日程・番組表',
      '俯瞰コース図',
      'スタンドと視界案内',
      '番号付き座席図',
      '確認用QRチケット',
      '出典付きの年表',
    ],
    countUpHeading: 'CountUp（読み上げは最終値を即通知）',
    statDistanceLabel: '東京優駿（日本ダービー）距離',
    statDistanceSuffix: 'm',
    statYearLabel: '東京競馬場 開設年',
    statYearSuffix: '年',
    statCrowdLabel: '1日入場者数の最多記録',
    statCrowdSuffix: '人',
    parallaxHeading: 'Parallax（装飾専用・最大40px）',
    parallaxBody: '本文の邪魔をせず、装飾の図形にわずかな奥行きだけを与えます。',
    parallaxCaption: 'イメージ図',
    sceneHeading: 'ホームストレッチ沿いの4つのエリア',
    sceneLabel: 'コース俯瞰とスタンド強調シーケンス',
    sceneOverview: 'ゆっくりスクロールするとコース全体が引いて見え、4つのエリアと参考価格が順に点灯します。',
    courseLabel: '4つのスタンドを備えた左回り芝コース俯瞰図',
    standBendName: 'コーナースタンド',
    standBendSentence: '最後の直線へ馬群が広がる第4コーナー付近を見渡せます。',
    standMainName: 'メインスタンド',
    standMainSentence: 'コース全体と向正面まで広く見通せます。',
    standFinishName: 'ゴール前スタンド',
    standFinishSentence: '決勝線の正面で接戦の瞬間を見られます。',
    standStandingName: '立ち見エリア',
    standStandingSentence: 'ラチ沿いから直線の迫力を間近に感じられます。',
  },
  vi: {
    sectionHeading: 'Bộ chuyển động khi cuộn',
    sectionIntro:
      'Ưu tiên CSS scroll-driven animation: ít thứ động cùng lúc, bám chặt theo tay cuộn, cuộn ngược lùi đúng đường cũ và dừng ngay khi tắt chuyển động.',
    splitLabel: 'SplitHeading (trình đọc màn hình đọc liền một câu)',
    splitLines: ['Mọi ngày đua lớn,', 'nhìn rõ từ trên cao.'],
    revealRiseHeading: 'Reveal: rise (chữ)',
    revealRiseBody: 'Khối chữ nhích lên 24px khi vào màn hình và không nhấp nháy khi rê cuộn qua lại.',
    revealDrawHeading: 'Reveal: draw (đường kẻ)',
    revealDrawBody: 'Đường kẻ mảnh và đường rào trường đua tự vẽ ra theo vị trí cuộn.',
    revealSettleHeading: 'Reveal: settle (hình lớn)',
    revealSettleBody: 'Sơ đồ đường đua thu gọn từ 1.06 về 1.00 mà không gây xô lệch bố cục.',
    staggerHeading: 'Reveal: stagger (tối đa 6 mục, cách nhau 50ms)',
    staggerItems: [
      'Lịch ngày đua mùa giải',
      'Sơ đồ đường đua nhìn từ trên',
      'Hướng dẫn khán đài và tầm nhìn',
      'Sơ đồ ghế đánh số',
      'Mã QR kiểm tra vé',
      'Dòng thời gian có nguồn',
    ],
    countUpHeading: 'CountUp (trình đọc màn hình nhận ngay số cuối)',
    statDistanceLabel: 'Cự ly Tokyo Yushun',
    statDistanceSuffix: ' m',
    statYearLabel: 'Năm khai trương Tokyo Racecourse',
    statYearSuffix: '',
    statCrowdLabel: 'Kỷ lục khán giả một ngày',
    statCrowdSuffix: '',
    parallaxHeading: 'Parallax (chỉ trang trí, tối đa 40px)',
    parallaxBody: 'Độ lệch nhẹ tạo chiều sâu cho hình trang trí mà không tranh sự chú ý với chữ.',
    parallaxCaption: 'Hình minh hoạ đường rào',
    sceneHeading: 'Bốn khán đài dọc đoạn về đích',
    sceneLabel: 'Cảnh thu nhỏ đường đua và bật sáng bốn khán đài',
    sceneOverview: 'Cuộn chậm để thu nhỏ toàn bộ đường đua, rồi lần lượt bật sáng từng khán đài kèm giá demo.',
    courseLabel: 'Sơ đồ đường đua cỏ ngược chiều kèm bốn khán đài',
    standBendName: 'Khán đài Khúc cua',
    standBendSentence: 'Gần khúc cua cuối nơi đoàn ngựa bung ra chọn làn.',
    standMainName: 'Khán đài Chính',
    standMainSentence: 'Tầm nhìn cao bao quát cả vòng đua lẫn đoạn đối diện.',
    standFinishName: 'Khán đài Đích',
    standFinishSentence: 'Đối diện ngay vạch đích cho những pha cán đích sát nút.',
    standStandingName: 'Vé đứng',
    standStandingSentence: 'Khu vực mở sát đường rào dọc đoạn nước rút cuối.',
  },
};
