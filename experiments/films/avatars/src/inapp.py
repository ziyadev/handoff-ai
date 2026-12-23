from film import *
B=LIGHT['bg']; K=LIGHT['k']; M=LIGHT['m']; LINE=(226,223,215); CARD=(252,251,248)
# (time, agent, state, headline or None)
ev=[(1.5,'handoff','thinking','Reading your message'),(2.9,'handoff','working','Passing it to the team'),(4.1,'handoff','done','Five of us are on it'),
(4.2,'investigator','working','Searching the checkout page'),(7.0,'investigator','done','Found it. The cookie bar covers the button.'),
(7.3,'fixer','working','Moving the bar out of the way'),(9.9,'fixer','done','Fixed in 1 file'),
(10.2,'reviewer','working','Reading the change'),(12.4,'reviewer','done','The change looks right'),
(12.7,'qa','working','Pressing the button on 6 phones'),(14.9,'qa','error','Still covered on small phones'),
(15.5,'fixer','working','Trying a smaller bar'),(17.3,'fixer','done','Fixed on every size'),
(17.5,'qa','working','Pressing it again'),(19.3,'qa','done','Works on 6 of 6 phones'),
(19.7,'release','question','Ready. Release it to everyone?'),(22.0,'release','working','Releasing'),(24.0,'release','done','Live for everyone')]
END=26.2; q24=lambda t:round(t*24)/24
order=[]; 
for t,a,s,x in ev:
    if a not in order: order.append(a)
born={a:q24(min(e[0] for e in ev if e[1]==a)) for a in order}
T=[dict(a=a,first='blank' ,go=[[q24(e[0]),e[2]] for e in ev if e[1]==a],t0=0,t1=END,small=False) for a in order]; R=tracks(T,'ia')
ROW=214; UY=262; TOP=560                      # user bubble, then rows
BTN=(q24(20.1),21.75)
def pill(c,x,y,w,h,r,colr,stroke=None):
    p=skia.Paint(AntiAlias=True,Color=col(colr)); rr=skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(x,y,w,h),r,r); c.drawRRect(rr,p)
    if stroke: q=skia.Paint(AntiAlias=True,Color=col(stroke),Style=skia.Paint.kStroke_Style,StrokeWidth=3); c.drawRRect(rr,q)
def draw(c,t):
    sc=430*io((t-19.55)/.45)-190*io((t-22.0)/.4); sc=max(0,sc)
    # user message
    a=ez((t+.5)/.35); 
    if t>=0:
        y=UY-sc+60*(1-a); c.saveLayerAlpha(None,int(255*a)); pill(c,236,y,796,212,54,K)
        text(c,'The checkout button does nothing',284,y+92,44,400,B); text(c,'on my phone. Can you fix it?',284,y+152,44,400,B); c.restore()
    for i,g in enumerate(order):
        if t<born[g]-.02: continue
        a=ez((t-born[g])/.4); y=TOP+i*ROW-sc+36*(1-a); E=[e for e in ev if e[1]==g]
        mark(c,fr(R[i],T[i],t),40,y,132,LIGHT)
        text(c,NM[AG.index(g)],204,y+54,40,600,K,a)
        for k,e in enumerate(E): label(c,e[3],t-q24(e[0])-.1,204,y+112,42,400,M if e[2]=='working' or e[2]=='thinking' else K,E[k+1][0]-e[0]-.12 if k+1<len(E) else None)
    # question buttons
    y=TOP+(len(order)-1)*ROW-sc+158; b=ez((t-BTN[0])/.3); d=ez((t-22.0)/.2,2)
    if t>BTN[0] and d<1:
        pr=io((t-21.6)/.09)*(1-io((t-21.8)/.12)); c.saveLayerAlpha(None,int(255*b*(1-d))); c.save(); s=1-.045*pr; c.translate(204+170,y+54+20*(1-b)); c.scale(s,s); pill(c,-170,-54,340,108,30,mixc(K,(90,87,80),pr)); text(c,'Release it',0,15,42,500,B,1,.5); c.restore()
        pill(c,572,y+20*(1-b),266,108,30,CARD,LINE); text(c,'Not yet',705,y+69+20*(1-b),42,500,K,1,.5)
        if pr>0: c.drawCircle(400,y+60,54,skia.Paint(AntiAlias=True,Color=skia.ColorSetARGB(int(46*pr),244,243,239)))
        c.restore()
    # header and composer
    p=skia.Paint(Color=col(B)); c.drawRect(skia.Rect.MakeWH(W,212),p); text(c,'9:41',78,72,44,600,K); 
    for i in range(4): pill(c,850+i*16,72-(12+i*7),10,12+i*7,3,K)
    pill(c,940,42,62,31,9,B,K); pill(c,946,48,44,19,4,K); pill(c,1006,51,6,13,3,K)
    text(c,'Checkout button',W/2,166,46,600,K,1,.5); s=skia.Paint(AntiAlias=True,Color=col(K),Style=skia.Paint.kStroke_Style,StrokeWidth=5,StrokeCap=skia.Paint.kRound_Cap,StrokeJoin=skia.Paint.kRound_Join); q=skia.Path(); q.moveTo(70,132); q.lineTo(52,150); q.lineTo(70,168); c.drawPath(q,s)
    c.drawRect(skia.Rect.MakeXYWH(0,210,W,2),skia.Paint(Color=col(LINE))); c.drawRect(skia.Rect.MakeXYWH(0,1712,W,208),p)
    pill(c,40,1722,1000,126,63,CARD,LINE); text(c,'Message the team',96,1800,44,400,(140,137,130)); c.drawCircle(977,1785,46,skia.Paint(AntiAlias=True,Color=col(K))); s.setColor(col(B)); s.setStrokeWidth(6); q=skia.Path(); q.moveTo(977,1804); q.lineTo(977,1767); q.moveTo(961,1782); q.lineTo(977,1766); q.lineTo(993,1782); c.drawPath(q,s); pill(c,390,1884,300,12,6,K)
if __name__=='__main__':
    keep={('handoff','thinking'),('investigator','done'),('qa','error'),('release','question'),('release','done')}
    cues=[q for r,a in zip(R,order) for q in r['cues'] if q['event']=='state_enter' and (a,q['state']) in keep]
    cues.append(dict(t=21.75,agent='Release',state='question',event='dab_land',weight=.35))
    if len(sys.argv)>1: strip(draw,[i*END/24 for i in range(24)],8,'work/ia_strip.png',248)
    else: render(draw,END,'in-app',cues,['--no-loops'])
