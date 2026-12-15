//+------------------------------------------------------------------+
//| IsobarBridge.mq5                                                 |
//| Sends this MT5 account's balance, open positions and closed      |
//| deals to your Isobar app, and uploads gold price history when    |
//| Isobar asks for it.                                              |
//|                                                                  |
//| READ-ONLY: this Expert Advisor never places, changes or closes   |
//| an order. It contains no trade functions at all.                 |
//|                                                                  |
//| Setup                                                            |
//| 1. Tools > Options > Expert Advisors: tick "Allow WebRequest for |
//|    listed URL" and add your Isobar address, e.g.                 |
//|    https://isobar.vercel.app                                     |
//| 2. Copy this file to MQL5/Experts, open it in MetaEditor and     |
//|    press Compile (F7).                                           |
//| 3. Drag IsobarBridge onto any chart. Paste ServerUrl and the     |
//|    BridgeToken from Isobar > Settings > MT5 bridge.              |
//+------------------------------------------------------------------+
#property copyright   "Isobar"
#property version     "1.00"
#property description "Read-only bridge to Isobar: account, positions, deals and gold history. Never trades."

input string ServerUrl   = "https://your-isobar.vercel.app"; // Isobar address (no trailing slash)
input string BridgeToken = "";                               // Bridge token from Isobar > Settings
input int    PushSeconds = 60;                               // Heartbeat in seconds (changes go out within 2 s)
input int    HistoryDays = 90;                               // Closed deals to send on first start (days)
input string GoldSymbol  = "";                               // Empty = detect (XAUUSD, GOLD, XAUUSDm, ...)

#define EA_VERSION   "1.0"
#define MAX_DEALS    500
#define CHUNK_BARS   5000

string   g_url;
string   g_gold;
datetime g_dealsFrom;
ulong    g_lastTicket = 0;   // newest deal already sent at time g_dealsFrom
ulong    g_lastPushMs = 0;
string   g_lastSig    = "";
int      g_failures   = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   if(StringLen(BridgeToken) < 20)
     {
      Alert("IsobarBridge: paste the bridge token from Isobar > Settings > MT5 bridge.");
      return(INIT_PARAMETERS_INCORRECT);
     }
   g_url = ServerUrl;
   while(StringLen(g_url) > 0 && StringGetCharacter(g_url, StringLen(g_url) - 1) == '/')
      g_url = StringSubstr(g_url, 0, StringLen(g_url) - 1);
   if(StringFind(g_url, "https://") != 0 && StringFind(g_url, "http://localhost") != 0 && StringFind(g_url, "http://127.0.0.1") != 0)
     {
      Alert("IsobarBridge: ServerUrl must start with https://");
      return(INIT_PARAMETERS_INCORRECT);
     }
   g_gold = DetectGold();
   g_dealsFrom = TimeCurrent() - (datetime)(MathMax(HistoryDays, 1) * 86400);
   PrintFormat("IsobarBridge %s: sending to %s, gold symbol %s. Read-only.", EA_VERSION, g_url, g_gold == "" ? "(none found)" : g_gold);
   EventSetTimer(2);
   Push();
   return(INIT_SUCCEEDED);
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   EventKillTimer();
  }

//+------------------------------------------------------------------+
void OnTimer()
  {
   ulong now = GetTickCount64();
   // Back off after failures: 2 s, then up to PushSeconds.
   ulong every = (ulong)MathMax(PushSeconds, 10) * 1000;
   if(g_failures > 0 && now - g_lastPushMs < (ulong)MathMin((double)g_failures * 10000.0, (double)every))
      return;
   string sig = Signature();
   if(sig != g_lastSig || now - g_lastPushMs >= every)
      Push();
  }

//+------------------------------------------------------------------+
//| Finds the broker's gold symbol                                   |
//+------------------------------------------------------------------+
string DetectGold()
  {
   if(GoldSymbol != "")
     {
      SymbolSelect(GoldSymbol, true);
      return(GoldSymbol);
     }
   if(IsGoldName(_Symbol))
      return(_Symbol);
   string best = "";
   int total = SymbolsTotal(false);
   for(int i = 0; i < total; i++)
     {
      string s = SymbolName(i, false);
      if(!IsGoldName(s))
         continue;
      if(StringFind(s, "XAUUSD") == 0 && (best == "" || StringLen(s) < StringLen(best)))
         best = s;
      else
         if(best == "")
            best = s;
     }
   if(best != "")
      SymbolSelect(best, true);
   return(best);
  }

bool IsGoldName(string s)
  {
   string u = s;
   StringToUpper(u);
   return(StringFind(u, "XAUUSD") >= 0 || StringFind(u, "GOLD") == 0);
  }

//+------------------------------------------------------------------+
//| A cheap fingerprint of what matters, to push changes quickly     |
//+------------------------------------------------------------------+
string Signature()
  {
   string s = DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2);
   int n = PositionsTotal();
   for(int i = 0; i < n; i++)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0)
         continue;
      s += "|" + (string)t + ":" + DoubleToString(PositionGetDouble(POSITION_VOLUME), 2) + ":" +
           DoubleToString(PositionGetDouble(POSITION_SL), 2) + ":" + DoubleToString(PositionGetDouble(POSITION_TP), 2);
     }
   if(HistorySelect(g_dealsFrom, TimeCurrent() + 86400))
      s += "|d" + (string)HistoryDealsTotal();
   return(s);
  }

//+------------------------------------------------------------------+
//| JSON helpers                                                     |
//+------------------------------------------------------------------+
string J(string v)
  {
   string out = "\"";
   int n = StringLen(v);
   for(int i = 0; i < n; i++)
     {
      ushort c = StringGetCharacter(v, i);
      if(c == '"')
         out += "\\\"";
      else
         if(c == '\\')
            out += "\\\\";
         else
            if(c < 32)
               out += StringFormat("\\u%04x", c);
            else
               out += ShortToString(c);
     }
   return(out + "\"");
  }

string N(double v, int digits = 2)
  {
   if(!MathIsValidNumber(v))
      return("0");
   return(DoubleToString(v, digits));
  }

string I(long v) { return(IntegerToString(v)); }

string B(bool v) { return(v ? "true" : "false"); }

//+------------------------------------------------------------------+
string AccountJson()
  {
   long mode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   string m = mode == ACCOUNT_TRADE_MODE_DEMO ? "demo" : mode == ACCOUNT_TRADE_MODE_CONTEST ? "contest" : "real";
   return("{\"login\":" + I(AccountInfoInteger(ACCOUNT_LOGIN)) +
          ",\"server\":" + J(AccountInfoString(ACCOUNT_SERVER)) +
          ",\"company\":" + J(AccountInfoString(ACCOUNT_COMPANY)) +
          ",\"currency\":" + J(AccountInfoString(ACCOUNT_CURRENCY)) +
          ",\"leverage\":" + I(AccountInfoInteger(ACCOUNT_LEVERAGE)) +
          ",\"balance\":" + N(AccountInfoDouble(ACCOUNT_BALANCE)) +
          ",\"equity\":" + N(AccountInfoDouble(ACCOUNT_EQUITY)) +
          ",\"margin\":" + N(AccountInfoDouble(ACCOUNT_MARGIN)) +
          ",\"freeMargin\":" + N(AccountInfoDouble(ACCOUNT_MARGIN_FREE)) +
          ",\"marginLevel\":" + N(AccountInfoDouble(ACCOUNT_MARGIN_LEVEL)) +
          ",\"profit\":" + N(AccountInfoDouble(ACCOUNT_PROFIT)) +
          ",\"tradeMode\":" + J(m) + "}");
  }

//+------------------------------------------------------------------+
string PositionsJson()
  {
   string out = "[";
   int n = PositionsTotal();
   int added = 0;
   for(int i = 0; i < n && added < 500; i++)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0)
         continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      int d = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      long type = PositionGetInteger(POSITION_TYPE);
      if(added > 0)
         out += ",";
      out += "{\"ticket\":" + I((long)t) +
             ",\"identifier\":" + I(PositionGetInteger(POSITION_IDENTIFIER)) +
             ",\"symbol\":" + J(sym) +
             ",\"type\":" + J(type == POSITION_TYPE_BUY ? "buy" : "sell") +
             ",\"volume\":" + N(PositionGetDouble(POSITION_VOLUME), 2) +
             ",\"priceOpen\":" + N(PositionGetDouble(POSITION_PRICE_OPEN), d) +
             ",\"sl\":" + N(PositionGetDouble(POSITION_SL), d) +
             ",\"tp\":" + N(PositionGetDouble(POSITION_TP), d) +
             ",\"priceCurrent\":" + N(PositionGetDouble(POSITION_PRICE_CURRENT), d) +
             ",\"profit\":" + N(PositionGetDouble(POSITION_PROFIT)) +
             ",\"swap\":" + N(PositionGetDouble(POSITION_SWAP)) +
             ",\"time\":" + I(PositionGetInteger(POSITION_TIME)) +
             ",\"magic\":" + I(PositionGetInteger(POSITION_MAGIC)) +
             ",\"comment\":" + J(StringSubstr(PositionGetString(POSITION_COMMENT), 0, 60)) + "}";
      added++;
     }
   return(out + "]");
  }

//+------------------------------------------------------------------+
string ReasonName(long r)
  {
   switch((int)r)
     {
      case DEAL_REASON_SL:     return("sl");
      case DEAL_REASON_TP:     return("tp");
      case DEAL_REASON_SO:     return("so");
      case DEAL_REASON_CLIENT: return("client");
      case DEAL_REASON_MOBILE: return("mobile");
      case DEAL_REASON_WEB:    return("web");
      case DEAL_REASON_EXPERT: return("expert");
     }
   return("other");
  }

string EntryName(long e)
  {
   switch((int)e)
     {
      case DEAL_ENTRY_IN:     return("in");
      case DEAL_ENTRY_OUT:    return("out");
      case DEAL_ENTRY_INOUT:  return("inout");
      case DEAL_ENTRY_OUT_BY: return("out_by");
     }
   return("in");
  }

//| Deals not yet sent, oldest first; reports the newest one sent.
string DealsJson(datetime &lastTime, ulong &lastTicket)
  {
   lastTime = g_dealsFrom;
   lastTicket = g_lastTicket;
   if(!HistorySelect(g_dealsFrom, TimeCurrent() + 86400))
      return("[]");
   string out = "[";
   int n = HistoryDealsTotal();
   int added = 0;
   for(int i = 0; i < n && added < MAX_DEALS; i++)
     {
      ulong t = HistoryDealGetTicket(i);
      if(t == 0)
         continue;
      long type = HistoryDealGetInteger(t, DEAL_TYPE);
      if(type != DEAL_TYPE_BUY && type != DEAL_TYPE_SELL)
         continue; // balance, credit and other non-trade deals
      datetime tm = (datetime)HistoryDealGetInteger(t, DEAL_TIME);
      if(tm < g_dealsFrom || (tm == g_dealsFrom && t <= g_lastTicket))
         continue; // sent already
      string sym = HistoryDealGetString(t, DEAL_SYMBOL);
      int d = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(added > 0)
         out += ",";
      out += "{\"ticket\":" + I((long)t) +
             ",\"order\":" + I(HistoryDealGetInteger(t, DEAL_ORDER)) +
             ",\"position\":" + I(HistoryDealGetInteger(t, DEAL_POSITION_ID)) +
             ",\"symbol\":" + J(sym) +
             ",\"type\":" + J(type == DEAL_TYPE_BUY ? "buy" : "sell") +
             ",\"entry\":" + J(EntryName(HistoryDealGetInteger(t, DEAL_ENTRY))) +
             ",\"volume\":" + N(HistoryDealGetDouble(t, DEAL_VOLUME), 2) +
             ",\"price\":" + N(HistoryDealGetDouble(t, DEAL_PRICE), d) +
             ",\"profit\":" + N(HistoryDealGetDouble(t, DEAL_PROFIT)) +
             ",\"swap\":" + N(HistoryDealGetDouble(t, DEAL_SWAP)) +
             ",\"commission\":" + N(HistoryDealGetDouble(t, DEAL_COMMISSION)) +
             ",\"fee\":" + N(HistoryDealGetDouble(t, DEAL_FEE)) +
             ",\"time\":" + I((long)tm) +
             ",\"reason\":" + J(ReasonName(HistoryDealGetInteger(t, DEAL_REASON))) +
             ",\"magic\":" + I(HistoryDealGetInteger(t, DEAL_MAGIC)) +
             ",\"comment\":" + J(StringSubstr(HistoryDealGetString(t, DEAL_COMMENT), 0, 60)) + "}";
      added++;
      if(tm > lastTime || (tm == lastTime && t > lastTicket))
        {
         lastTime = tm;
         lastTicket = t;
        }
     }
   return(out + "]");
  }

//+------------------------------------------------------------------+
//| HTTP                                                             |
//+------------------------------------------------------------------+
int Post(string path, string body, string &response)
  {
   char data[];
   char result[];
   string headers;
   int len = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0)
      ArrayResize(data, len - 1); // drop the terminating zero
   string h = "Content-Type: application/json\r\nX-Bridge-Token: " + BridgeToken + "\r\n";
   ResetLastError();
   int code = WebRequest("POST", g_url + path, h, 15000, data, result, headers);
   response = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   if(code == -1)
     {
      int err = GetLastError();
      if(err == 4014 || err == 4060)
         Print("IsobarBridge: allow ", g_url, " in Tools > Options > Expert Advisors > Allow WebRequest for listed URL.");
      else
         Print("IsobarBridge: couldn't reach Isobar (error ", err, ").");
     }
   return(code);
  }

//+------------------------------------------------------------------+
long ServerOffset()
  {
   return((long)(TimeTradeServer() - TimeGMT()));
  }

//+------------------------------------------------------------------+
void Push()
  {
   datetime newest;
   ulong newestTicket;
   string deals = DealsJson(newest, newestTicket);
   string body = "{\"v\":1,\"ea\":" + J(EA_VERSION) +
                 ",\"offset\":" + I(ServerOffset()) +
                 ",\"every\":" + I((long)MathMax(PushSeconds, 10)) +
                 ",\"gold\":" + J(g_gold) +
                 ",\"account\":" + AccountJson() +
                 ",\"positions\":" + PositionsJson() +
                 ",\"deals\":" + deals +
                 ",\"terminal\":{\"connected\":" + B(TerminalInfoInteger(TERMINAL_CONNECTED) != 0) +
                 ",\"build\":" + I(TerminalInfoInteger(TERMINAL_BUILD)) +
                 ",\"tradeAllowed\":" + B(TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) != 0) + "}}";
   string resp;
   int code = Post("/api/mt5/push", body, resp);
   g_lastPushMs = GetTickCount64();
   if(code != 200)
     {
      g_failures++;
      if(code == 401)
         Print("IsobarBridge: Isobar doesn't know this token. Make a new one in Isobar > Settings and paste it here.");
      else
         if(code > 0)
            Print("IsobarBridge: Isobar answered ", code, ": ", StringSubstr(resp, 0, 200));
      return;
     }
   g_failures = 0;
   // Next time, send only deals newer than these.
   g_dealsFrom = newest;
   g_lastTicket = newestTicket;
   g_lastSig = Signature();
   if(StringFind(resp, "\"history\"") >= 0)
      UploadHistory(JsonString(resp, "id"), JsonString(resp, "tf"), (int)JsonNumber(resp, "bars"));
  }

//+------------------------------------------------------------------+
//| Tiny readers for Isobar's flat replies                           |
//+------------------------------------------------------------------+
string JsonString(string s, string key)
  {
   string k = "\"" + key + "\":\"";
   int a = StringFind(s, k);
   if(a < 0)
      return("");
   a += StringLen(k);
   int b = StringFind(s, "\"", a);
   return(b < 0 ? "" : StringSubstr(s, a, b - a));
  }

double JsonNumber(string s, string key)
  {
   string k = "\"" + key + "\":";
   int a = StringFind(s, k);
   if(a < 0)
      return(0);
   a += StringLen(k);
   int b = a;
   while(b < StringLen(s))
     {
      ushort c = StringGetCharacter(s, b);
      if((c < '0' || c > '9') && c != '.' && c != '-')
         break;
      b++;
     }
   return(StringToDouble(StringSubstr(s, a, b - a)));
  }

//+------------------------------------------------------------------+
ENUM_TIMEFRAMES TfFrom(string tf)
  {
   if(tf == "M1")  return(PERIOD_M1);
   if(tf == "M5")  return(PERIOD_M5);
   if(tf == "M15") return(PERIOD_M15);
   if(tf == "M30") return(PERIOD_M30);
   if(tf == "H1")  return(PERIOD_H1);
   if(tf == "H4")  return(PERIOD_H4);
   if(tf == "D1")  return(PERIOD_D1);
   return(PERIOD_CURRENT);
  }

//+------------------------------------------------------------------+
//| Uploads gold bars Isobar asked for, in chunks                    |
//+------------------------------------------------------------------+
void UploadHistory(string id, string tf, int bars)
  {
   ENUM_TIMEFRAMES p = TfFrom(tf);
   if(id == "" || p == PERIOD_CURRENT || bars <= 0)
      return;
   string offset = I(ServerOffset());
   string head = "{\"id\":" + J(id) + ",\"symbol\":" + J(g_gold) + ",\"offset\":" + offset;
   string resp;
   if(g_gold == "")
     {
      Post("/api/mt5/history", head + ",\"seq\":0,\"total\":0,\"bars\":[],\"error\":\"No gold symbol found; set GoldSymbol\"}", resp);
      return;
     }
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int got = -1;
   // The terminal may still be downloading history from the broker: try for up to ~20 seconds.
   for(int attempt = 0; attempt < 10 && got <= 0; attempt++)
     {
      got = CopyRates(g_gold, p, 0, bars, rates);
      if(got <= 0)
         Sleep(2000);
     }
   if(got <= 0)
     {
      Post("/api/mt5/history", head + ",\"seq\":0,\"total\":0,\"bars\":[],\"error\":" +
           J("MT5 returned no bars (error " + I(GetLastError()) + ")") + "}", resp);
      return;
     }
   int d = (int)SymbolInfoInteger(g_gold, SYMBOL_DIGITS);
   int total = (got + CHUNK_BARS - 1) / CHUNK_BARS;
   PrintFormat("IsobarBridge: uploading %d %s bars of %s in %d parts.", got, tf, g_gold, total);
   for(int c = 0; c < total; c++)
     {
      string arr = "[";
      int from = c * CHUNK_BARS;
      int to = MathMin(got, from + CHUNK_BARS);
      for(int i = from; i < to; i++)
        {
         if(i > from)
            arr += ",";
         arr += "[" + I((long)rates[i].time) + "," + N(rates[i].open, d) + "," + N(rates[i].high, d) + "," +
                N(rates[i].low, d) + "," + N(rates[i].close, d) + "," + I((long)rates[i].tick_volume) + "]";
        }
      arr += "]";
      string body = head + ",\"tf\":" + J(tf) + ",\"seq\":" + I(c) + ",\"total\":" + I(total) + ",\"bars\":" + arr + "}";
      int code = -1;
      for(int attempt = 0; attempt < 3 && code != 200; attempt++)
         code = Post("/api/mt5/history", body, resp);
      if(code != 200)
        {
         Print("IsobarBridge: history upload stopped at part ", c + 1, " of ", total, ". Ask again from Isobar.");
         return;
        }
     }
   Print("IsobarBridge: history upload finished.");
  }
//+------------------------------------------------------------------+
