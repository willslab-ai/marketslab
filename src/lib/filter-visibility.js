export function getVisibleFilters(view, segmentView) {
  const trend = view === 'trend';
  const analytical = trend || ['shape', 'map', 'comps'].includes(view);
  return {
    date: analytical,
    marketPrice: analytical && !(trend && segmentView),
    marketPerSf: trend && !segmentView,
    segmentPrice: trend && segmentView === true,
    segmentPerSf: trend && segmentView === true
  };
}
