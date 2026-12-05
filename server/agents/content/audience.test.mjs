import { describe, expect, it } from 'vitest';
import { audienceFit, audienceKicker, audienceTarget, intelKinds, kindsNamed, namesAudience, postAudiences, postTarget, sharedAudience } from './audience.mjs';

// Owner direction, December 5, 2026: every Intel image, ad and post says who it is for.
describe('who CareMetric Intel marketing speaks to', () => {
  it('markets Intel to its five primary markets and hospitals', () => {
    expect(intelKinds).toEqual(['home health agencies', 'hospice agencies', 'nursing homes', 'personal care homes', 'assisted living facilities', 'hospitals']);
    expect(postAudiences).toEqual([...intelKinds, sharedAudience]);
  });

  it('reads the kinds a text names in the order it names them', () => {
    expect(kindsNamed('Hospice teams: see which hospitals send the most referrals', 'caremetric-intel')).toEqual(['hospice agencies', 'hospitals']);
    expect(kindsNamed('Skilled nursing and home-health marketers', 'caremetric-intel')).toEqual(['nursing homes', 'home health agencies']);
    expect(kindsNamed('ALF and PCH administrators', 'caremetric-intel')).toEqual(['assisted living facilities', 'personal care homes']);
    expect(kindsNamed('Your team, in one place', 'caremetric-intel')).toEqual([]);
    // A word that only contains "ALF" or "PCH" names neither.
    expect(kindsNamed('Behalf of our patches', 'caremetric-intel')).toEqual([]);
  });

  it('turns a brief\'s audience into a target, or none when it names no kind of organization', () => {
    expect(audienceTarget('caremetric-intel', 'Marketing leaders at hospice agencies')).toEqual({ product: 'caremetric-intel', kinds: ['hospice agencies'] });
    expect(audienceTarget('caremetric-intel', 'Marketing directors at home health and hospice agencies')).toEqual({ product: 'caremetric-intel', kinds: ['home health agencies', 'hospice agencies'] });
    expect(audienceTarget('caremetric-intel', 'Busy owners')).toBeNull();
    expect(audienceTarget('caremetric-intel', null)).toBeNull();
  });

  it('turns a post\'s audience into a target: one kind, or every kind for the shared audience', () => {
    expect(postTarget('caremetric-intel', 'nursing homes')).toEqual({ product: 'caremetric-intel', kinds: ['nursing homes'] });
    expect(postTarget('caremetric-intel', sharedAudience)).toEqual({ product: 'caremetric-intel', kinds: intelKinds });
    expect(postTarget('caremetric-intel', 'dentists')).toBeNull();
  });

  // Owner, December 5, 2026: "We aren't doing anything with CareBase at this point. Only Intel."
  it('leaves every other product alone: no kinds, no target, nothing checked', () => {
    expect(kindsNamed('Personal care home administrators', 'carebase')).toEqual([]);
    expect(audienceTarget('carebase', 'Administrators at personal care homes')).toBeNull();
    expect(postTarget('carebase', 'personal care homes')).toBeNull();
    expect(postTarget('carebase', sharedAudience)).toBeNull();
  });

  it('accepts words that name the target, and refuses "you" and "your team" alone', () => {
    const hospice = postTarget('caremetric-intel', 'hospice agencies');
    expect(namesAudience('Hospice marketing teams: see your county.', hospice)).toBe(true);
    expect(namesAudience('Marketing teams: see your county.', hospice)).toBe(false);
    expect(namesAudience('Home health teams: see your county.', hospice)).toBe(false);
    const everyone = postTarget('caremetric-intel', sharedAudience);
    expect(namesAudience('Healthcare marketers: plan the week.', everyone)).toBe(true);
    expect(namesAudience('Senior care teams: plan the week.', everyone)).toBe(true);
    expect(namesAudience('Nursing home and hospice teams: plan the week.', everyone)).toBe(true);
    expect(namesAudience('Your team: plan the week.', everyone)).toBe(false);
    // One kind does not name several: the hospitals here are where referrals come from, not who is reading.
    expect(namesAudience('Your team: see which hospitals send your county\'s patients.', everyone)).toBe(false);
    // Nothing to check without a target.
    expect(namesAudience('', null)).toBe(true);
  });

  it('writes the line an image opens with', () => {
    expect(audienceKicker(postTarget('caremetric-intel', 'hospice agencies'))).toBe('For hospice marketing teams');
    expect(audienceKicker(postTarget('caremetric-intel', 'assisted living facilities'))).toBe('For assisted living marketing teams');
    expect(audienceKicker(postTarget('caremetric-intel', sharedAudience))).toBe('For healthcare marketing teams');
    expect(audienceKicker(null)).toBe('');
    // Each kicker names its own kind, so the checks accept it.
    for (const audience of postAudiences) {
      const target = postTarget('caremetric-intel', audience);
      expect(namesAudience(audienceKicker(target), target), audience).toBe(true);
    }
  });

  it('never puts an image for one kind of organization on a post for another', () => {
    const hospice = postTarget('caremetric-intel', 'hospice agencies');
    expect(audienceFit('For hospice marketing teams', hospice)).toBe(2);
    expect(audienceFit('', hospice)).toBe(1);
    expect(audienceFit(undefined, hospice)).toBe(1);
    expect(audienceFit('For healthcare marketing teams', hospice)).toBe(1);
    expect(audienceFit('For nursing home marketing teams', hospice)).toBe(0);
    const everyone = postTarget('caremetric-intel', sharedAudience);
    expect(audienceFit('For healthcare marketing teams', everyone)).toBe(2);
    expect(audienceFit('For home health and hospice teams', everyone)).toBe(2);
    expect(audienceFit('', everyone)).toBe(1);
    expect(audienceFit('For nursing home marketing teams', everyone)).toBe(0);
    expect(audienceFit('For nursing home marketing teams', null)).toBe(1);
  });
});
