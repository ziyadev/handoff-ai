import json,subprocess,re,numpy as np,skia
from PIL import Image
LIGHT=dict(bg=(244,243,239),k=(28,27,25),o=(228,64,31),m=(120,117,110)); DARK=dict(bg=(24,23,21),k=(240,236,226),o=(240,84,46),m=(150,146,137))
AG=['handoff','investigator','fixer','reviewer','security','release','qa','tests']; NM=['Handoff','Investigator','Fixer','Reviewer','Security','Release','QA','Test writer']
ST=['idle','thinking','working','question','waiting','paused','error','done']
_c={}
def path(d):
    if d in _c: return _c[d]
    p=skia.Path(); b=[]
    for m in re.finditer(r'([MLQZ])([^MLQZ]*)',d):
        v=[float(x) for x in re.findall(r'-?[\d.]+',m[2])]
        {'M':lambda:p.moveTo(*v),'L':lambda:p.lineTo(*v),'Q':lambda:p.quadTo(*v),'Z':lambda:p.close()}[m[1]]()
    p.setFillType(skia.PathFillType.kWinding)
    if len(_c)<6000: _c[d]=p
    return p
col=lambda c:skia.Color(*c)
def mark(c,L,x,y,s,pal,alpha=1):
    """box 0..100 placed with its -8..108 margin inside a square of size s at x,y"""
    c.save(); c.translate(x,y); c.scale(s/116,s/116); c.translate(8,8); c.saveLayer(None,None)
    for l in L:
        p=skia.Paint(AntiAlias=True)
        if l['k']=='cut':
            p.setBlendMode(skia.BlendMode.kDstOut)
            if l.get('w'): p.setStyle(skia.Paint.kStrokeAndFill_Style); p.setStrokeWidth(l['w']); p.setStrokeJoin(skia.Paint.kMiter_Join); p.setStrokeMiter(2.5)
        else: p.setColor(col(pal['k' if l['k']=='ink' else 'o']))
        c.drawPath(path(l['d']),p)
    c.restore(); c.restore()
def dump(spec,name='q'):
    json.dump(spec,open(f'work/{name}.in','w')); subprocess.check_call(['node','src/dump.mjs',f'work/{name}.in',f'work/{name}.out']); return json.load(open(f'work/{name}.out'))
def save(s,f): Image.fromarray(s.toarray(colorType=skia.kRGBA_8888_ColorType)[:,:,:3]).save(f)
def surf(w,h,bg): s=skia.Surface(w,h); c=s.getCanvas(); c.clear(col(bg)); return s,c
def grid(spec,cols,f,fn,pal=LIGHT,labels=None):
    L=dump(spec); rows=-(-len(L)//cols); s,c=surf(cols*f,rows*f,pal['bg'])
    for i,l in enumerate(L):
        if l: mark(c,l,(i%cols)*f,(i//cols)*f,f,pal)
    save(s,fn)
