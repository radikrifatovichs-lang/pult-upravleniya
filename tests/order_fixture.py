"""Only fictional order rows for browser tests; no marketplace connection."""
from datetime import datetime,timedelta,timezone
def fixture(market):
 now=datetime.now(timezone.utc);today=now.astimezone(timezone(timedelta(hours=5))).date();yesterday=str(today-timedelta(days=1))
 rows=[{'date':yesterday,'article':'PRIVATE_ORDER_SENTINEL','product_id':'123','price_minor':160000,'quantity':5,'cancelled_quantity':0}]
 return {'market':market,'snapshot':{'market':market,'complete':True,'observed_at':now.isoformat(),'as_of':now.isoformat(),'period':{'start':str(today-timedelta(days=30)),'end':str(today),'timezone':'Asia/Yekaterinburg'},'source':'fictional orders','price_basis':'seller_price_before_marketplace_subsidy','includes_cancelled':True,'rows':rows,'totals':{'quantity':5,'cancelled_quantity':0,'amount_minor':800000,'unpriced_quantity':0}},'last_error':None}
def intercept(context,headers):
 def route(r):
  if r.request.method=='OPTIONS':r.fulfill(status=204,headers=headers);return
  market='ozon' if 'market=ozon' in r.request.url else 'wb';r.fulfill(json=fixture(market),headers=headers)
 context.route('**/functions/v1/pult-orders*',route)
