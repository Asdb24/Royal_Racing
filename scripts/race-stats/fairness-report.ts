import type { FairnessAccum } from './fairness-worker';
import { chiSquareCritical1Pct, chiSquareUniform, meanAndCI95, proportionCI95 } from './stats';

export function mergeFairnessAccums(parts: readonly FairnessAccum[], runners: number): FairnessAccum {
  const first = parts[0];
  if (!first) throw new Error('No fairness worker results to merge');
  const out: FairnessAccum = {
    ...first,
    saddleWins: [...first.saddleWins],
    saddleRankSum: [...first.saddleRankSum],
    saddleRankSqSum: [...first.saddleRankSqSum],
    gateWins: [...first.gateWins],
    gateRankSum: [...first.gateRankSum],
    gateRankSqSum: [...first.gateRankSqSum],
    styleCount: { ...first.styleCount },
    styleWins: { ...first.styleWins },
    styleRankSum: { ...first.styleRankSum },
  };
  for (let p = 1; p < parts.length; p += 1) {
    const a = parts[p];
    if (!a) continue;
    out.races += a.races;
    for (let i = 0; i < runners; i += 1) {
      out.saddleWins[i] = (out.saddleWins[i] ?? 0) + (a.saddleWins[i] ?? 0);
      out.saddleRankSum[i] = (out.saddleRankSum[i] ?? 0) + (a.saddleRankSum[i] ?? 0);
      out.saddleRankSqSum[i] = (out.saddleRankSqSum[i] ?? 0) + (a.saddleRankSqSum[i] ?? 0);
      out.gateWins[i] = (out.gateWins[i] ?? 0) + (a.gateWins[i] ?? 0);
      out.gateRankSum[i] = (out.gateRankSum[i] ?? 0) + (a.gateRankSum[i] ?? 0);
      out.gateRankSqSum[i] = (out.gateRankSqSum[i] ?? 0) + (a.gateRankSqSum[i] ?? 0);
    }
    out.gateSlopeSum += a.gateSlopeSum;
    out.gateSlopeSqSum += a.gateSlopeSqSum;
    out.saddleSlopeSum += a.saddleSlopeSum;
    out.saddleSlopeSqSum += a.saddleSlopeSqSum;
    out.lastTimeSum += a.lastTimeSum;
    out.lastTimeSqSum += a.lastTimeSqSum;
    out.lastTimeMin = Math.min(out.lastTimeMin, a.lastTimeMin);
    out.lastTimeMax = Math.max(out.lastTimeMax, a.lastTimeMax);
    out.firstTimeSum += a.firstTimeSum;
    out.firstTimeSqSum += a.firstTimeSqSum;
    out.firstTimeMin = Math.min(out.firstTimeMin, a.firstTimeMin);
    out.firstTimeMax = Math.max(out.firstTimeMax, a.firstTimeMax);
    out.durationOut2545 += a.durationOut2545;
    out.durationOut2832 += a.durationOut2832;
    out.leadChanges3sSum += a.leadChanges3sSum;
    out.leadChanges3sSqSum += a.leadChanges3sSqSum;
    out.leadChanges3sMin = Math.min(out.leadChanges3sMin, a.leadChanges3sMin);
    out.leadChanges3sMax = Math.max(out.leadChanges3sMax, a.leadChanges3sMax);
    out.late25Dist += a.late25Dist;
    out.late25Time += a.late25Time;
    out.halfWinDist += a.halfWinDist;
    out.halfWinTime += a.halfWinTime;
    for (const s of ['front', 'stalker', 'closer'] as const) {
      out.styleCount[s] += a.styleCount[s];
      out.styleWins[s] += a.styleWins[s];
      out.styleRankSum[s] += a.styleRankSum[s];
    }
  }
  return out;
}

function fmtPctCI(count: number, n: number): string {
  const ci = proportionCI95(count, n);
  return `${(ci.mean * 100).toFixed(2).padStart(5)}% [${(ci.lo * 100).toFixed(2)}, ${(ci.hi * 100).toFixed(2)}]`;
}

function fmtMeanCI(sum: number, sqSum: number, n: number, digits = 4): string {
  const ci = meanAndCI95(sum, sqSum, n);
  return `${ci.mean.toFixed(digits)} ±${ci.halfWidth.toFixed(digits)}`;
}

function printDistributionTables(accum: FairnessAccum): { gateRankFail: number; gateWinFail: number } {
  const n = accum.races;
  const rCount = accum.runners;
  console.log('Saddle | Wins  | Share [95% CI]          | AvgRank ±95% CI');
  for (let i = 0; i < rCount; i += 1) {
    const w = accum.saddleWins[i] ?? 0;
    const rankStr = fmtMeanCI(accum.saddleRankSum[i] ?? 0, accum.saddleRankSqSum[i] ?? 0, n);
    console.log(`  #${i + 1}   | ${String(w).padStart(5)} | ${fmtPctCI(w, n)} | ${rankStr}`);
  }
  console.log('');
  console.log('Gate | Wins  | Share [95% CI]          | AvgRank ±95% CI');
  let gateRankFail = 0;
  let gateWinFail = 0;
  for (let i = 0; i < rCount; i += 1) {
    const w = accum.gateWins[i] ?? 0;
    const share = (w / n) * 100;
    const avgRank = (accum.gateRankSum[i] ?? 0) / n;
    if (rCount === 8) {
      if (avgRank < 4.46 || avgRank > 4.54) gateRankFail += 1;
      if (share < 12.0 || share > 13.0) gateWinFail += 1;
    }
    const rankStr = fmtMeanCI(accum.gateRankSum[i] ?? 0, accum.gateRankSqSum[i] ?? 0, n);
    console.log(`  ${i + 1}  | ${String(w).padStart(5)} | ${fmtPctCI(w, n)} | ${rankStr}`);
  }
  return { gateRankFail, gateWinFail };
}

function printDramaAndStyles(accum: FairnessAccum): string[] {
  const n = accum.races;
  const lcCI = meanAndCI95(accum.leadChanges3sSum, accum.leadChanges3sSqSum, n);
  const lateD = proportionCI95(accum.late25Dist, n);
  const lateT = proportionCI95(accum.late25Time, n);
  const halfD = proportionCI95(accum.halfWinDist, n);
  const halfT = proportionCI95(accum.halfWinTime, n);
  console.log(`Finish time (last, s):  min=${accum.lastTimeMin.toFixed(2)} mean=${(accum.lastTimeSum / n).toFixed(2)} max=${accum.lastTimeMax.toFixed(2)} (out 28..32: ${accum.durationOut2832}, out 25..45: ${accum.durationOut2545})`);
  console.log(`Finish time (first, s): min=${accum.firstTimeMin.toFixed(2)} mean=${(accum.firstTimeSum / n).toFixed(2)} max=${accum.firstTimeMax.toFixed(2)}`);
  console.log(`Lead changes (>=3s):    mean=${lcCI.mean.toFixed(3)} ±${lcCI.halfWidth.toFixed(3)} [min=${accum.leadChanges3sMin}, max=${accum.leadChanges3sMax}] (limit >= 3.0)`);
  console.log(`Late 25% lead change:   dist=${fmtPctCI(accum.late25Dist, n)} | time=${fmtPctCI(accum.late25Time, n)} (limit >= 40%)`);
  console.log(`Halfway leader wins:    dist=${fmtPctCI(accum.halfWinDist, n)} | time=${fmtPctCI(accum.halfWinTime, n)} (limit 15%..35%)`);
  console.log('Styles:');
  for (const s of ['front', 'stalker', 'closer'] as const) {
    const cnt = accum.styleCount[s];
    const wins = accum.styleWins[s];
    const avgRank = cnt > 0 ? accum.styleRankSum[s] / cnt : 0;
    console.log(`  ${s.padEnd(7)} winRate=${cnt > 0 ? ((wins / cnt) * 100).toFixed(2) : '0.00'}% winShare=${((wins / n) * 100).toFixed(1)}% avgRank=${avgRank.toFixed(3)}`);
  }
  const failures: string[] = [];
  if (accum.durationOut2545 > 0) failures.push(`durationOut2545=${accum.durationOut2545}`);
  if (accum.runners === 8) {
    if (lcCI.mean < 3.0) failures.push(`leadChanges3s=${lcCI.mean.toFixed(3)} < 3.0`);
    if (lateD.mean < 0.4 || lateT.mean < 0.4) failures.push(`late25=${(lateD.mean * 100).toFixed(1)}%/${(lateT.mean * 100).toFixed(1)}% < 40%`);
    if (halfD.mean < 0.15 || halfD.mean > 0.35 || halfT.mean < 0.15 || halfT.mean > 0.35) {
      failures.push(`halfWin=${(halfD.mean * 100).toFixed(1)}%/${(halfT.mean * 100).toFixed(1)}% not in [15%,35%]`);
    }
  }
  return failures;
}

export function reportFairnessAccum(accum: FairnessAccum, elapsedMs: number, workersUsed: number): string[] {
  const n = accum.races;
  const rCount = accum.runners;
  const chiLimit = chiSquareCritical1Pct(rCount - 1);
  const saddleChi = chiSquareUniform(accum.saddleWins);
  const gateChi = chiSquareUniform(accum.gateWins);
  const slopeVarNull = 1 / (rCount - 1);
  const gateSlopeMean = accum.gateSlopeSum / n;
  const gateSlopeZ = gateSlopeMean / Math.sqrt(slopeVarNull / n);
  const saddleSlopeMean = accum.saddleSlopeSum / n;
  const saddleSlopeZ = saddleSlopeMean / Math.sqrt(slopeVarNull / n);

  console.log(`--- 2. Fairness & Drama (${n} races, ${rCount} runners, ${workersUsed} workers, ${elapsedMs}ms) ---`);
  console.log(`Saddlecloth chi-square: ${saddleChi.toFixed(4)} (1% limit < ${chiLimit.toFixed(2)}) | rank slope=${saddleSlopeMean.toFixed(5)} (z=${saddleSlopeZ.toFixed(2)})`);
  console.log(`Gate chi-square:        ${gateChi.toFixed(4)} (1% limit < ${chiLimit.toFixed(2)}) | rank slope=${gateSlopeMean.toFixed(5)} (z=${gateSlopeZ.toFixed(2)})`);
  const { gateRankFail, gateWinFail } = printDistributionTables(accum);
  const dramaFailures = printDramaAndStyles(accum);
  console.log('');

  const failures: string[] = [...dramaFailures];
  if (saddleChi >= chiLimit) failures.push(`saddleChi(n=${rCount})=${saddleChi.toFixed(4)} >= ${chiLimit.toFixed(2)}`);
  if (gateChi >= chiLimit) failures.push(`gateChi(n=${rCount})=${gateChi.toFixed(4)} >= ${chiLimit.toFixed(2)}`);
  if (gateRankFail > 0) failures.push(`gateRankOutOf446_454=${gateRankFail}`);
  if (gateWinFail > 0) failures.push(`gateWinOutOf120_130=${gateWinFail}`);
  return failures;
}
