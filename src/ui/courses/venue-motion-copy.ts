import type { Locale } from '@/i18n/routing';
import type { StandCode } from '@/ui/course';

export interface VenueMotionCopy {
  foundedLabel: string;
  foundedSuffix: string;
  capacityLabel: string;
  capacitySuffix: string;
  standsHeading: string;
  standsIntro: string;
  standNames: Record<StandCode, string>;
  standNotes: Record<StandCode, string>;
  standKind: { reserved: string; general: string };
  standingKind: string;
  standRoof: { covered: string; open: string };
  seatsSuffix: string;
  standingSuffix: string;
}

export const VENUE_MOTION_COPY: Record<Locale, VenueMotionCopy> = {
  en: {
    foundedLabel: 'Founded',
    foundedSuffix: '',
    capacityLabel: 'Stand capacity',
    capacitySuffix: ' places',
    standsHeading: 'Stands along the homestretch',
    standsIntro: 'Scroll to light each stand in sequence from the final bend to the finish rail.',
    standNames: {
      bend: 'Bend stand',
      main: 'Main stand',
      finish: 'Finish stand',
      standing: 'Standing area',
    },
    standNotes: {
      bend: 'Frames the runners entering the homestretch with a broad corner sightline.',
      main: 'Centered along the straight with the clearest overall race pacing view.',
      finish: 'Set directly opposite the finish post for tight late surges.',
      standing: 'Ground-level rail access close to the turf and hooves.',
    },
    standKind: { reserved: 'Reserved', general: 'General' },
    standingKind: 'General',
    standRoof: { covered: 'Covered', open: 'Open air' },
    seatsSuffix: ' seats',
    standingSuffix: ' places',
  },
  ja: {
    foundedLabel: '開設年',
    foundedSuffix: '年',
    capacityLabel: 'スタンド定員',
    capacitySuffix: '人',
    standsHeading: 'ホームストレッチのスタンド',
    standsIntro: 'スクロールに合わせて、ホームストレッチ沿いの各エリアが順に点灯します。',
    standNames: {
      bend: 'コーナースタンド',
      main: 'メインスタンド',
      finish: 'ゴール前スタンド',
      standing: '立ち見エリア',
    },
    standNotes: {
      bend: '第4コーナーから直線へ向かう隊列の広がりを見渡せる位置です。',
      main: '直線の中央にあり、レース全体の流れをバランスよく追えます。',
      finish: '決勝線の正面に位置し、ゴール前の接戦を間近で体感できます。',
      standing: '馬場に最も近いラチ沿いの開放的な観戦エリアです。',
    },
    standKind: { reserved: '指定席', general: '自由席' },
    standingKind: '自由エリア',
    standRoof: { covered: '屋根あり', open: '屋外' },
    seatsSuffix: '席',
    standingSuffix: '人',
  },
  vi: {
    foundedLabel: 'Năm thành lập',
    foundedSuffix: '',
    capacityLabel: 'Sức chứa khán đài',
    capacitySuffix: ' chỗ',
    standsHeading: 'Khán đài dọc đoạn thẳng về đích',
    standsIntro: 'Cuộn trang để lần lượt làm sáng từng khu vực dọc đoạn thẳng về đích.',
    standNames: {
      bend: 'Khán đài góc cua',
      main: 'Khán đài chính',
      finish: 'Khán đài vạch đích',
      standing: 'Khu vực đứng sát rào',
    },
    standNotes: {
      bend: 'Đón đoàn ngựa thoát cua cuối vào đoạn thẳng với góc nhìn rộng.',
      main: 'Nằm giữa đoạn thẳng, dễ theo dõi toàn bộ nhịp chạy của cuộc đua.',
      finish: 'Đặt ngay đối diện cột đích cho những pha nước rút sát nút.',
      standing: 'Đứng sát đường rào mặt đất, gần đường chạy nhất.',
    },
    standKind: { reserved: 'Ghế đặt trước', general: 'Tự do' },
    standingKind: 'Tự do',
    standRoof: { covered: 'Có mái che', open: 'Ngoài trời' },
    seatsSuffix: ' ghế',
    standingSuffix: ' chỗ đứng',
  },
};
