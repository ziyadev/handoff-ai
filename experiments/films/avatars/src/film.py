import sys; sys.path.insert(0,'src'); from rast import *; from multiprocessing import Pool
W,H,FPS=1080,1920,60
F={w:skia.Typeface.MakeFromFile(f'work/fonts/Geist-{w}.ttf') for w in (400,500,600)}
_f={}
def font(sz,w):
    if (sz,w) not in _f:
        f=skia.Font(F[w],sz); f.setSubpixel(True); f.setEdging(skia.Font.Edging.kAntiAlias); f.setHinting(skia.FontHinting.kNone); _f[sz,w]=f
    return _f[sz,w]
def mixc(a,b,t): return tuple(round(x+(y-x)*t) for x,y in zip(a,b))
def text(c,s,x,y,sz,w,colr,al=1,align=0,track=0):
    f=font(sz,w); p=skia.Paint(AntiAlias=True,Color=skia.ColorSetA(col(colr),int(255*max(0,min(1,al)))))
    ws=[f.measureText(ch) for ch in s]; T=sum(ws)+track*sz*(len(s)-1) if track else f.measureText(s); x-=T*align
    if not track: c.drawString(s,x,y,f,p); return T
    # keep kerning: position by prefix widths
    for i,ch in enumerate(s): c.drawString(ch,x+f.measureText(s[:i+1])-ws[i]+track*sz*i,y,f,p)
    return T
def ez(t,p=3): t=max(0,min(1,t)); return 1-(1-t)**p
def io(t): t=max(0,min(1,t)); return t*t*(3-2*t)
def tracks(T,name):
    json.dump(T,open(f'work/{name}.in','w')); subprocess.check_call(['node','src/seq.mjs',f'work/{name}.in',f'work/{name}.out']); return json.load(open(f'work/{name}.out'))
def fr(R,T,t):
    k=int(t*24+1e-6)-round(T['t0']*24); return R['frames'][R['ids'][max(0,min(k,len(R['ids'])-1))]]
def label(c,s,t,x,y,sz,w,colr,out=None,al=1):
    """a line of type that rises out of its own baseline"""
    a=ez(t/.32); b=0 if out is None else ez((t-out)/.16,2)
    if t<0 or b>=1: return
    c.save(); c.clipRect(skia.Rect.MakeXYWH(0,y-sz*.98,W,sz*1.27)); text(c,s,x,y+sz*(1-a)*1.1-sz*b*1.1,sz,w,colr,al,track=-.035 if sz>60 else -.01); c.restore()
def render(draw,dur,name,cues,extra=()):
    N=round(dur*FPS); json.dump(sorted(cues,key=lambda q:q['t']),open(f'{name}.cues.json','w'),indent=0)
    global _draw; _draw=draw
    p=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgba','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-c:v','libx264','-preset','slow','-crf','15','-pix_fmt','yuv420p','-vf','scale=out_color_matrix=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',f'work/{name}.silent.mp4'],stdin=subprocess.PIPE)
    with Pool(4) as pool:
        for b in pool.imap(one,range(N),chunksize=12): p.stdin.write(b)
    p.stdin.close(); assert p.wait()==0
    subprocess.check_call(['python3','sound/mix.py',f'work/{name}.silent.mp4',f'{name}.cues.json',f'{name}.mp4',*extra])
    print(name,N/FPS,'s',len(cues),'cues',os.path.getsize(f'{name}.mp4')/1e6,'MB')
_mem=[None,None]
def one(i):
    s,c=surf(W,H,LIGHT['bg']); _draw(c,i/FPS); return s.toarray(colorType=skia.kRGBA_8888_ColorType).tobytes()
def strip(draw,ts,cols,fn,w=216):
    global _draw; _draw=draw
    im=Image.new('RGB',(cols*w,-(-len(ts)//cols)*round(w*H/W)))
    for i,t in enumerate(ts):
        s,c=surf(W,H,LIGHT['bg']); draw(c,t); im.paste(Image.fromarray(s.toarray(colorType=skia.kRGBA_8888_ColorType)[:,:,:3]).resize((w,round(w*H/W)),Image.LANCZOS),((i%cols)*w,i//cols*round(w*H/W)))
    im.save(fn)
import os
WORDS=dict(idle='Ready',thinking='Thinking',working='Working',question='Needs you',waiting='Waiting',paused='Paused',error='Stuck',done='Done')
