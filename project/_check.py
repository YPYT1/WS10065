import pandas as pd

# 配送时间
df = pd.read_excel(r'D:/0-1论文/WS10065/project/data/配送订单的运输时间.xlsx', sheet_name=0)
df.columns = ['center', 'city', 'days']
print("=== 各中心服务城市数 ===")
print(df.groupby('center')['city'].count())

print("\n=== 各城市最优中心(按配送时间) ===")
for city in sorted(df['city'].unique()):
    sub = df[df['city'] == city]
    best = sub.loc[sub['days'].idxmin()]
    all_times = {r['center']: r['days'] for _, r in sub.iterrows()}
    print(f"  {city}: best={best['center']}({best['days']}d) | {all_times}")

# 订单
orders = pd.read_excel(r'D:/0-1论文/WS10065/project/data/订单.xlsx', sheet_name=0)
orders.columns = ['order_id', 'order_date', 'province', 'city', 'product', 'quantity']
print(f"\n=== 订单统计 ===")
print(f"总订单: {len(orders)}")
print(f"日期范围: {orders['order_date'].min()} ~ {orders['order_date'].max()}")
print(f"城市分布:\n{orders['city'].value_counts()}")

# 运输距离
dist = pd.read_excel(r'D:/0-1论文/WS10065/project/data/运输距离.xlsx', sheet_name=0)
print(f"\n=== 运输距离 ===")
print(dist.head(10).to_string())
