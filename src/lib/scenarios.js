export const demoScenarios = [
  {
    id: 'sonoma-mixed', name: 'Sonoma Mixed Market', file: 'sonoma-synthetic-sample.csv',
    description: 'Compare the whole market with the subject’s competitive segment.',
    subject: { living: 2240, lot: 8600, price: 1185000 },
    chart: { view: 'trend', model: 'linear', segment: false }
  },
  {
    id: 'inflection-turn', name: 'Boom-to-Cooling Inflection', file: 'inflection-turn.csv',
    description: 'Compare a straight-line fit with the rise and subsequent decline in fitted prices.',
    subject: { living: 1850, lot: 7500, price: 820000 },
    chart: { view: 'trend', model: 'both', degree: '2', segment: false }
  },
  {
    id: 'rural-acreage', name: 'Rural Acreage & Outliers', file: 'rural-acreage.csv',
    description: 'Explore the full range of lot sizes and the two simulated non-arm’s-length transfers.',
    subject: { living: 1900, lot: 87120, price: 715000 },
    chart: { view: 'shape', shapeRange: 'full', mapMetric: 'lot', compWeights: [20, 35, 45] }
  }
];

export function scenarioById(id) {
  return demoScenarios.find(scenario => scenario.id === id);
}

export async function scenarioCsv(payload) {
  if (!payload?.gzip) throw new Error('The embedded scenario is missing.');
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Open this file in a browser with gzip support, or choose a scenario CSV from the sample folder.');
  }
  const bytes = Uint8Array.from(atob(payload.gzip), char => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
