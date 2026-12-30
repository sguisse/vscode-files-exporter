const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

export function formatMoney(amount: number): string {
    return euros.format(amount);
}
