import {
  FINISH,
  FIXED_DT,
  HALF_WIDTH,
  RADIUS,
  STRAIGHT_LENGTH,
  createRace,
  stepRace,
  type RaceState,
} from '../../src/race-sim';
import { median, pearson, percentile, type Config } from './stats';

const HALF_ARC = Math.PI * RADIUS;
const BACK_START = STRAIGHT_LENGTH + HALF_ARC;
const BACK_END = BACK_START + STRAIGHT_LENGTH;
const BEND_END = BACK_END + HALF_ARC;
const FINAL_150_START = FINISH - 150;
const MIN_RAIL = -(HALF_WIDTH - 8);

type RealismAccum = {
  crossingsList: number[];
  backWidthsMean: number[];
  bendWidthsMean: number[];
  backWidthsLead: number[];
  bendWidthsLead: number[];
  finalWidthsLead: number[];
  finalWidthsMean: number[];
  midSpreads: number[];
  midSpreadsBroad: number[];
  corrPerRace: number[];
  travelCVs: number[];
  initWidthSum: number;
  midRailSteps: number;
  midTotalSteps: number;
  broadRailSteps: number;
  broadTotalSteps: number;
  travelMinSum: number;
  travelMaxSum: number;
};

function createAccum(): RealismAccum {
  return {
    crossingsList: [],
    backWidthsMean: [],
    bendWidthsMean: [],
    backWidthsLead: [],
    bendWidthsLead: [],
    finalWidthsLead: [],
    finalWidthsMean: [],
    midSpreads: [],
    midSpreadsBroad: [],
    corrPerRace: [],
    travelCVs: [],
    initWidthSum: 0,
    midRailSteps: 0,
    midTotalSteps: 0,
    broadRailSteps: 0,
    broadTotalSteps: 0,
    travelMinSum: 0,
    travelMaxSum: 0,
  };
}

function updateCrossings(state: RaceState, runners: number, prevSigns: number[]): number {
  let crossed = 0;
  let pIdx = 0;
  for (let i = 0; i < runners; i += 1) {
    const ri = state.runners[i];
    if (!ri) continue;
    for (let j = i + 1; j < runners; j += 1) {
      const rj = state.runners[j];
      if (!rj) continue;
      const diff = ri.offset - rj.offset;
      const sign = diff > 0 ? 1 : diff < 0 ? -1 : 0;
      const prev = prevSigns[pIdx] ?? 0;
      if (prev !== 0 && sign !== 0 && sign !== prev) {
        crossed += 1;
        prevSigns[pIdx] = sign;
      } else if (prev === 0 && sign !== 0) {
        prevSigns[pIdx] = sign;
      }
      pIdx += 1;
    }
  }
  return crossed;
}

function averageCorrelation(dOffSeries: readonly number[][], runners: number): number {
  let corrSum = 0;
  let corrPairs = 0;
  for (let i = 0; i < runners; i += 1) {
    const si = dOffSeries[i];
    if (!si) continue;
    for (let j = i + 1; j < runners; j += 1) {
      const sj = dOffSeries[j];
      if (!sj) continue;
      corrSum += pearson(si, sj);
      corrPairs += 1;
    }
  }
  return corrPairs > 0 ? corrSum / corrPairs : 0;
}

function recordBuckets(accum: RealismAccum, meanD: number, minD: number, maxD: number, minO: number, width: number): void {
  if (meanD >= BACK_START && meanD <= BACK_END) {
    accum.backWidthsMean.push(width);
    accum.midSpreads.push(maxD - minD);
    accum.midTotalSteps += 1;
    if (minO - MIN_RAIL < 6) accum.midRailSteps += 1;
  } else if (meanD > BACK_END && meanD <= BEND_END) {
    accum.bendWidthsMean.push(width);
  }
  if (meanD >= 800 && meanD <= 2100) {
    accum.midSpreadsBroad.push(maxD - minD);
    accum.broadTotalSteps += 1;
    if (minO - MIN_RAIL < 6) accum.broadRailSteps += 1;
  }
  if (maxD >= BACK_START && maxD <= BACK_END) accum.backWidthsLead.push(width);
  if (maxD > BACK_END && maxD <= BEND_END) accum.bendWidthsLead.push(width);
  if (maxD >= FINAL_150_START && maxD <= FINISH) accum.finalWidthsLead.push(width);
  if (meanD >= FINAL_150_START && meanD <= FINISH) accum.finalWidthsMean.push(width);
}

function measureRace(accum: RealismAccum, seed: number, runners: number): void {
  const state = createRace(seed, runners);
  const initOffs = state.runners.map((r) => r.offset);
  accum.initWidthSum += Math.max(...initOffs) - Math.min(...initOffs);
  const prevOffs = [...initOffs];
  const prevSigns: number[] = [];
  for (let i = 0; i < runners; i += 1) {
    for (let j = i + 1; j < runners; j += 1) {
      const diff = (initOffs[i] ?? 0) - (initOffs[j] ?? 0);
      prevSigns.push(diff > 0 ? 1 : diff < 0 ? -1 : 0);
    }
  }
  const dOffSeries: number[][] = Array.from({ length: runners }, () => []);
  const travel = Array.from({ length: runners }, () => 0);
  let raceCrossings = 0;
  let steps = 0;

  while (state.phase !== 'finished' && steps < 6000) {
    stepRace(state, FIXED_DT);
    steps += 1;
    if (state.phase === 'gate') continue;
    let minO = Infinity;
    let maxO = -Infinity;
    let minD = Infinity;
    let maxD = -Infinity;
    let sumD = 0;
    for (let i = 0; i < runners; i += 1) {
      const r = state.runners[i];
      if (!r) continue;
      const dOff = r.offset - (prevOffs[i] ?? r.offset);
      dOffSeries[i]?.push(dOff);
      travel[i] = (travel[i] ?? 0) + Math.abs(dOff);
      prevOffs[i] = r.offset;
      minO = Math.min(minO, r.offset);
      maxO = Math.max(maxO, r.offset);
      minD = Math.min(minD, r.distance);
      maxD = Math.max(maxD, r.distance);
      sumD += r.distance;
    }
    raceCrossings += updateCrossings(state, runners, prevSigns);
    recordBuckets(accum, sumD / runners, minD, maxD, minO, maxO - minO);
  }

  accum.crossingsList.push(raceCrossings);
  const meanTravel = travel.reduce((a, b) => a + b, 0) / runners;
  const varTravel = travel.reduce((a, b) => a + (b - meanTravel) ** 2, 0) / runners;
  accum.travelCVs.push(meanTravel > 0 ? Math.sqrt(varTravel) / meanTravel : 0);
  accum.travelMinSum += Math.min(...travel);
  accum.travelMaxSum += Math.max(...travel);
  accum.corrPerRace.push(averageCorrelation(dOffSeries, runners));
}

function reportRealism(accum: RealismAccum, cfg: Config, elapsedMs: number): string[] {
  const failures: string[] = [];
  const avgInitWidth = accum.initWidthSum / cfg.realismRaces;
  const sortedCross = [...accum.crossingsList].sort((a, b) => a - b);
  const avgCross = accum.crossingsList.reduce((a, b) => a + b, 0) / cfg.realismRaces;
  const minCross = sortedCross[0] ?? 0;
  const backMedMean = median(accum.backWidthsMean);
  const bendMedMean = median(accum.bendWidthsMean);
  const backMedLead = median(accum.backWidthsLead);
  const bendMedLead = median(accum.bendWidthsLead);
  const finalMedLead = median(accum.finalWidthsLead);
  const finalMedMean = median(accum.finalWidthsMean);
  const spreadMed = median(accum.midSpreads);
  const spreadBroadMed = median(accum.midSpreadsBroad);
  const railShareMid = accum.midTotalSteps > 0 ? accum.midRailSteps / accum.midTotalSteps : 0;
  const railShareBroad = accum.broadTotalSteps > 0 ? accum.broadRailSteps / accum.broadTotalSteps : 0;
  const avgCorr = accum.corrPerRace.reduce((a, b) => a + b, 0) / cfg.realismRaces;
  const avgTravelCV = accum.travelCVs.reduce((a, b) => a + b, 0) / cfg.realismRaces;
  const fanRatioLead = bendMedLead > 0 ? finalMedLead / bendMedLead : 0;
  const fanRatioMean = bendMedMean > 0 ? finalMedMean / bendMedMean : 0;
  const fanRatioLeadVsMeanBend = bendMedMean > 0 ? finalMedLead / bendMedMean : 0;

  console.log('');
  console.log(`--- 4. Realism & Pack Dynamics (${cfg.realismRaces} races, ${elapsedMs}ms) ---`);
  console.log(`init pack width (avg):          ${avgInitWidth.toFixed(2)} (60% = ${(avgInitWidth * 0.6).toFixed(2)})`);
  console.log(`lateral crossings/race:         min=${minCross} p50=${percentile(sortedCross, 0.5)} mean=${avgCross.toFixed(2)} p95=${percentile(sortedCross, 0.95)} max=${sortedCross[sortedCross.length - 1] ?? 0} (limit mean>=8, min>=2)`);
  console.log(`backstretch width (mean idx):   med=${backMedMean.toFixed(2)} (${((backMedMean / avgInitWidth) * 100).toFixed(1)}% of init, limit <60%)`);
  console.log(`final bend width (mean idx):    med=${bendMedMean.toFixed(2)} (${((bendMedMean / avgInitWidth) * 100).toFixed(1)}% of init, limit <60%)`);
  console.log(`backstretch width (lead idx):   med=${backMedLead.toFixed(2)} (${((backMedLead / avgInitWidth) * 100).toFixed(1)}% of init)`);
  console.log(`final bend width (lead idx):    med=${bendMedLead.toFixed(2)} (${((bendMedLead / avgInitWidth) * 100).toFixed(1)}% of init)`);
  console.log(`final 150 width (lead idx):     med=${finalMedLead.toFixed(2)} (${((fanRatioLead - 1) * 100).toFixed(1)}% vs lead bend, ${((fanRatioLeadVsMeanBend - 1) * 100).toFixed(1)}% vs mean bend, limit >=+25%)`);
  console.log(`final 150 width (mean idx):     med=${finalMedMean.toFixed(2)} (${((fanRatioMean - 1) * 100).toFixed(1)}% vs mean bend)`);
  console.log(`rail hug (<6u from rail):       backstretch=${(railShareMid * 100).toFixed(1)}% | broad(800..2100)=${(railShareBroad * 100).toFixed(1)}% (limit >=80%)`);
  console.log(`mid-race pack spread (dist):    backstretch med=${spreadMed.toFixed(1)} | broad med=${spreadBroadMed.toFixed(1)} (limit 130..320)`);
  console.log(`pairwise dOffset corr (mean):   ${avgCorr.toFixed(4)} (limit <0.5)`);
  console.log(`lateral travel/horse (avg):     min=${(accum.travelMinSum / cfg.realismRaces).toFixed(1)} max=${(accum.travelMaxSum / cfg.realismRaces).toFixed(1)} CV=${(avgTravelCV * 100).toFixed(1)}%`);

  if (avgCross < 8) failures.push(`avgCrossings=${avgCross.toFixed(2)} < 8`);
  if (minCross < 2) failures.push(`minCrossings=${minCross} < 2`);
  if (backMedMean >= avgInitWidth * 0.6) failures.push(`backWidthMean=${backMedMean.toFixed(2)} >= 60%`);
  if (bendMedMean >= avgInitWidth * 0.6) failures.push(`bendWidthMean=${bendMedMean.toFixed(2)} >= 60%`);
  if (backMedLead >= avgInitWidth * 0.6) failures.push(`backWidthLead=${backMedLead.toFixed(2)} >= 60%`);
  if (bendMedLead >= avgInitWidth * 0.6) failures.push(`bendWidthLead=${bendMedLead.toFixed(2)} >= 60%`);
  if (fanRatioLead < 1.25) failures.push(`finalFanLead=${((fanRatioLead - 1) * 100).toFixed(1)}% < 25%`);
  if (fanRatioLeadVsMeanBend < 1.25) failures.push(`finalFanLeadVsMeanBend=${((fanRatioLeadVsMeanBend - 1) * 100).toFixed(1)}% < 25%`);
  if (railShareMid < 0.8) failures.push(`railShareMid=${(railShareMid * 100).toFixed(1)}% < 80%`);
  if (railShareBroad < 0.8) failures.push(`railShareBroad=${(railShareBroad * 100).toFixed(1)}% < 80%`);
  if (spreadMed < 130 || spreadMed > 320) failures.push(`midSpreadMed=${spreadMed.toFixed(1)} not in [130,320]`);
  if (avgCorr >= 0.5) failures.push(`avgCorr=${avgCorr.toFixed(4)} >= 0.5`);
  return failures;
}

export function runRealismCheck(cfg: Config, seedAt: (k: number) => number, runners: number): string[] {
  const t0 = Date.now();
  const accum = createAccum();
  for (let k = 0; k < cfg.realismRaces; k += 1) {
    measureRace(accum, seedAt(k), runners);
  }
  return reportRealism(accum, cfg, Date.now() - t0);
}
