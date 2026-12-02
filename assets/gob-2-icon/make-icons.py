from PIL import Image, ImageDraw, ImageFilter
S=1024; INK=(30,26,29,255)
src=Image.open('monitor-source.png').convert('RGBA')
a=src.getchannel('A').point(lambda v:255 if v>20 else 0)
mon=src.crop(a.getbbox())
def tile(bg,dot):
    import numpy as np
    base=Image.new('RGBA',(S,S),(0,0,0,0))
    m=40; r=210; box=[m,m,S-m,S-m]
    t=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(t)
    d.rounded_rectangle(box,r,fill=bg)
    mask=Image.new('L',(S,S),0); ImageDraw.Draw(mask).rounded_rectangle(box,r,fill=255)
    dots=Image.new('RGBA',(S,S),(0,0,0,0)); dd=ImageDraw.Draw(dots)
    for x in range(0,S,48):
        for y in range(0,S,48): dd.rectangle([x+20,y+20,x+31,y+31],fill=dot)
    t.alpha_composite(Image.composite(dots,Image.new('RGBA',(S,S),(0,0,0,0)),mask))
    # film grain on the background only
    rng=np.random.default_rng(7); arr=np.array(t).astype(np.int16)
    n=rng.normal(0,13,(S,S,1)).astype(np.int16)
    arr[...,:3]=np.clip(arr[...,:3]+n,0,255); t=Image.fromarray(arr.astype(np.uint8),'RGBA')
    t.putalpha(mask)
    ImageDraw.Draw(t).rounded_rectangle(box,r,outline=INK,width=22)
    base.alpha_composite(t)
    H=720; W=round(mon.width*H/mon.height); mm=mon.resize((W,H),Image.LANCZOS)
    ma=np.array(mm).astype(np.int16); mn=np.random.default_rng(11).normal(0,11,(H,W,1)).astype(np.int16)
    ma[...,:3]=np.clip(ma[...,:3]+mn,0,255); mm=Image.fromarray(ma.astype(np.uint8),'RGBA')
    x=(S-W)//2; y=(S-H)//2+8
    shadow=Image.new('RGBA',(S,S),(0,0,0,0)); ImageDraw.Draw(shadow).ellipse([x+40,y+H-30,x+W-20,y+H+40],fill=(30,26,29,120))
    base.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    base.alpha_composite(mm,(x,y))
    return base
variants={'coral':((255,90,78,255),(226,70,59,255)),'pink':((255,138,216,255),(232,111,192,255)),'teal':((91,191,186,255),(71,168,163,255))}
imgs={k:tile(*v) for k,v in variants.items()}
for k,im in imgs.items(): im.save(f'gob-icon-{k}-1024.png')
# preview sheet
sheet=Image.new('RGBA',(1500,620),(255,241,230,255)); 
for i,(k,im) in enumerate(imgs.items()):
    sheet.alpha_composite(im.resize((400,400),Image.LANCZOS),(60+i*480,30))
    for j,s in enumerate([64,32,16]):
        sheet.alpha_composite(im.resize((s,s),Image.LANCZOS),(120+i*480+j*100,470+(64-s)))
sheet.convert('RGB').save('preview.png')

def small(bg,dot):
    base=Image.new('RGBA',(S,S),(0,0,0,0)); m=20; r=200
    d=ImageDraw.Draw(base); d.rounded_rectangle([m,m,S-m,S-m],r,fill=bg,outline=INK,width=40)
    H=800; W=round(mon.width*H/mon.height); mm=mon.resize((W,H),Image.LANCZOS)
    base.alpha_composite(mm,((S-W)//2,(S-H)//2+10)); return base
import os
for k,v in variants.items():
    os.makedirs(k,exist_ok=True); big=imgs[k]; sm=small(*v)
    sizes=[16,24,32,48,64,128,256,512,1024]
    for s in sizes:
        (sm if s<=48 else big).resize((s,s),Image.LANCZOS).save(f'{k}/icon-{s}.png')
    frames=[Image.open(f'{k}/icon-{s}.png') for s in [16,24,32,48,64,128,256]]
    frames[-1].save(f'{k}/GOB.ico',sizes=[(s,s) for s in [16,24,32,48,64,128,256]],append_images=frames[:-1])
    big.save(f'{k}/GOB.icns',sizes=[(16,16),(32,32),(64,64),(128,128),(256,256),(512,512),(1024,1024)])
    big.save(f'{k}/icon.png')
