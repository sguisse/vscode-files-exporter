export function nextSort(config, column, shift) {
    const current = config.find((item) => item.column === column);
    const direction = current?.direction === 'desc' ? 'asc' : 'desc';
    if (!shift) return [{ column, direction }];
    return current
        ? config.map((item) => item.column === column ? { column, direction } : item)
        : [...config, { column, direction: 'desc' }];
}
