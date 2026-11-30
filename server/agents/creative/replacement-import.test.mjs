import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { syntheticPng, syntheticMp4 } from './fixtures.mjs';
import { validateReplacementImport } from './replacement-import.mjs';

const originalAssetId = 'c7259ea2-f35d-4f23-92f6-84af6fa29a91';
const png = syntheticPng(1080,1350);
const file = bytes => ({ data: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') });
const row = { originalAssetId, placement:'meta.feed_portrait', headline:'Research your healthcare market',
  primaryText:'CareMetric Intel helps healthcare teams research their markets.', description:'',
  cta:'Start free trial',destination:'https://www.caremetricintel.com/',altText:'Healthcare market research advertisement.',
  captions:'',...file(png) };
const payload = (...assets) => ({attested:true,assets});
describe('owner replacement package validation', () => {
  it('preserves the exact artwork, original reference and approved destination', () => {
    const [saved] = validateReplacementImport(payload(row));
    expect(saved).toMatchObject({originalAssetId,width:1080,height:1350,contentType:'image/png',durationSeconds:null,
      sha256:row.sha256,data:row.data,destination:row.destination});
  });
  it('refuses duplicate originals, absent attestation, and manipulated bytes', () => {
    expect(() => validateReplacementImport(payload(row,row))).toThrow(/duplicate original/);
    expect(() => validateReplacementImport({assets:[row],attested:false})).toThrow(/attestation/);
    expect(() => validateReplacementImport(payload({...row,sha256:'0'.repeat(64)}))).toThrow(/checksum/);
    expect(() => validateReplacementImport(payload({...row,data:row.data+'='}))).toThrow(/replacement file/);
  });
  it('checks dimensions from bytes and rejects external or mismatched destinations', () => {
    expect(() => validateReplacementImport(payload({...row,...file(syntheticPng(1080,1080))}))).toThrow(/1080 x 1350/);
    expect(() => validateReplacementImport(payload({...row,destination:'https://example.test/'}))).toThrow(/destination/);
    expect(() => validateReplacementImport(payload({...row,cta:'Get county report'}))).toThrow(/destination/);
  });
  it('accepts a matching fifteen-second captioned MP4 without re-encoding it', () => {
    const v = {...row,placement:'meta.video_portrait',...file(syntheticMp4({width:1080,height:1350,seconds:15})),
      captions:'WEBVTT\n\n00:00:00.000 --> 00:00:15.000\nResearch your healthcare market.\n'};
    expect(validateReplacementImport(payload(v))[0]).toMatchObject({width:1080,height:1350,durationSeconds:15,contentType:'video/mp4',data:v.data});
    expect(() => validateReplacementImport(payload({...v,captions:''}))).toThrow(/captions/);
  });
  it('does not accept obsolete offer claims', () => {
    expect(() => validateReplacementImport(payload({...row,headline:'Founders Sale: 50% off your first year'}))).toThrow(/copy needs correction/);
  });
});
