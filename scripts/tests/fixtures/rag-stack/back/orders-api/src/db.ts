export const db = {
    query(sql: string, args: unknown[]): Promise<Array<{ total: number }>> {
        return Promise.resolve([{ total: sql.length + args.length }]);
    }
};
