import { describe, expect, it } from 'vitest';
import { cvss2BaseScore, cvss3BaseScore, severityFromScore, severityFromVectors } from '../src/core/vulns/cvss.ts';
import { toVulnerability } from '../src/core/vulns/osv.ts';

describe('cvss3BaseScore', () => {
  // Scores de référence publiés (calculateur FIRST, NVD).
  it.each([
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', 10],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', 8.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H', 7.5],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1],
    ['CVSS:3.0/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N', 5.5],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:N/A:N', 3.7],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
  ])('%s → %s', (vector, score) => {
    expect(cvss3BaseScore(vector)).toBe(score);
  });

  it('métriques temporelles ignorées ; vecteur incomplet, v2 ou v4 : pas de score', () => {
    expect(cvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/E:U/RL:O')).toBe(9.8);
    expect(cvss3BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/C:H/I:H/A:H')).toBeNull();
    expect(cvss3BaseScore('AV:N/AC:L/Au:N/C:P/I:P/A:P')).toBeNull();
    expect(cvss3BaseScore('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N')).toBeNull();
  });
});

describe('cvss2BaseScore', () => {
  // Scores de référence publiés (NVD).
  it.each([
    ['AV:N/AC:L/Au:N/C:P/I:P/A:P', 7.5],
    ['AV:N/AC:L/Au:N/C:C/I:C/A:C', 10],
    ['AV:N/AC:M/Au:N/C:N/I:P/A:N', 4.3],
    ['AV:L/AC:L/Au:N/C:P/I:N/A:N', 2.1],
    ['CVSS:2.0/AV:N/AC:L/Au:S/C:P/I:P/A:P', 6.5],
    ['AV:N/AC:L/Au:N/C:N/I:N/A:N', 0],
  ])('%s → %s', (vector, score) => {
    expect(cvss2BaseScore(vector)).toBe(score);
  });

  it('incomplet ou autre version : pas de score', () => {
    expect(cvss2BaseScore('AV:N/AC:L/C:P/I:P/A:P')).toBeNull();
    expect(cvss2BaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBeNull();
  });
});

describe('severityFromScore', () => {
  it('échelle qualitative de FIRST', () => {
    expect([9, 8.9, 7, 6.9, 4, 3.9, 0.1, 0].map(severityFromScore)).toEqual(['critical', 'high', 'high', 'medium', 'medium', 'low', 'low', 'low']);
  });

  it('v3 avant v2, quel que soit l’ordre ; v2 seul : échelle NVD v2 (pas de « critique »)', () => {
    expect(severityFromVectors(['CVSS:4.0/AV:N', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N'])).toBe('medium');
    expect(severityFromVectors(['AV:N/AC:L/Au:N/C:C/I:C/A:C', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N'])).toBe('medium');
    expect(severityFromVectors(['AV:N/AC:L/Au:N/C:C/I:C/A:C'])).toBe('high');
    expect(severityFromVectors(['AV:N/AC:M/Au:N/C:N/I:P/A:N'])).toBe('medium');
    expect(severityFromVectors(['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N'])).toBeNull();
    expect(severityFromVectors([])).toBeNull();
  });
});

describe('toVulnerability : sévérité OSV absente', () => {
  it('déduite du vecteur CVSS v3, même s’il suit un vecteur v4', () => {
    const v = toVulnerability({
      id: 'GHSA-x',
      severity: [
        { type: 'CVSS_V4', score: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N' },
        { type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' },
      ],
    });
    expect(v.severity).toBe('critical');
  });

  it('la sévérité publiée par la base prime ; sans vecteur calculable : unknown', () => {
    const vector = [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }];
    expect(toVulnerability({ id: 'A', severity: vector, database_specific: { severity: 'MODERATE' } }).severity).toBe('medium');
    expect(toVulnerability({ id: 'B' }).severity).toBe('unknown');
    expect(toVulnerability({ id: 'C', severity: [{ type: 'CVSS_V2', score: 'AV:N/AC:L/Au:N/C:P/I:P/A:P' }] }).severity).toBe('high');
    expect(toVulnerability({ id: 'D', severity: [{ type: 'CVSS_V4', score: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N' }] }).severity).toBe('unknown');
  });
});
