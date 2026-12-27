"""LayerScope v1. Run: python layerscope.py clean.png perturbed.png --out run.json
CLI requires torch, torchvision and Pillow. The first run downloads ResNet-50
weights from torchvision. The export_pair function needs only PyTorch.
"""
from pathlib import Path
import json
import torch
import torch.nn.functional as F


def _map(x, y):
    delta = (x-y).abs()
    if x.ndim == 3:
        # CHW. Compare the same channel on both passes.
        idx = int(delta.flatten(1).amax(1).argmax())
        x, y, delta = x[idx], y[idx], delta[idx]
        label = f"Channel {idx+1} with the largest absolute change"
    elif x.ndim == 2:
        label = "Matrix • rows × features"
    else:
        x, y, delta = [z.reshape(1,-1) for z in (x,y,delta)]
        label = "Flattened units in order"
    h, w = x.shape
    size = min(16,h), min(16,w)
    preview = F.adaptive_avg_pool2d(torch.stack([x,y,delta]),size)
    if h == 1 and size[1]==16:
        size = 4,4
    return dict(rows=size[0],cols=size[1],description=label,
                **{key:[float(f"{v:.6g}") for v in z.flatten().tolist()]
                   for key,z in zip(("clean","perturbed","delta"),preview)})


def _thumbnail(raw):
    if raw.ndim!=4 or raw.shape[1] not in (1,3) or raw.min()<0 or raw.max()>1:
        raise ValueError("Thumbnails require [1, 1 or 3, H, W] inputs in [0,1].")
    im=F.interpolate(raw.float(),(64,64),mode='bilinear',align_corners=False,antialias=True)
    return im[0].expand(3,-1,-1).permute(1,2,0).mul(255).round().byte().flatten().tolist()


@torch.no_grad()
def export_pair(model, clean, perturbed, layers, out="run.json", *,
                name=None, method="Paired inputs", preprocess=None,
                classes=None, thumbnails=False, maps=True, note=""):
    """Export one matched input pair from an eval-mode classifier.
    Inputs have a singleton batch dimension. Use preprocess for normalization.
    Layer names are taken from model.named_modules(). Hook outputs should be
    tensors, or tuples with a tensor first. Batch dimension must come first.
    Distances use all elements except the singleton batch dimension.
    For models with custom output types, wrap the model or adapt tensor().
    The output file can contain sensitive data. Inspect it before sharing.
    """
    if any(m.training for m in model.modules()):
        raise ValueError("Call model.eval() before exporting.")
    if clean.shape != perturbed.shape or clean.ndim<2 or clean.shape[0]!=1:
        raise ValueError("Expected a matched pair with batch size 1.")
    layers=list(layers)
    modules=dict(model.named_modules())
    if not layers or len(set(layers))!=len(layers) or any(k not in modules or not k for k in layers):
        raise ValueError("Choose unique, nonempty names from model.named_modules().")

    def tensor(output):
        z=output[0] if isinstance(output,(tuple,list)) else output
        if not isinstance(z,torch.Tensor) or z.ndim<2 or z.shape[0]!=1 or z.numel()==0:
            raise ValueError("Expected a nonempty, batch-first tensor with batch size 1.")
        return z[0].detach().to(device="cpu",dtype=torch.float32,copy=True)

    def capture(raw):
        outputs,counts,handles=[],{},[]
        def hook(key):
            def record(_module,_args,output):
                counts[key]=counts.get(key,0)+1
                suffix=f" #{counts[key]}" if counts[key]>1 else ""
                outputs.append((key+suffix,tensor(output)))
                if len(outputs)>128:
                    raise ValueError("Select at most 128 module calls.")
            return record
        try:
            for k in layers:
                handles.append(modules[k].register_forward_hook(hook(k)))
            logits=tensor(model(preprocess(raw.clone()) if preprocess else raw.clone()))
        finally:
            for handle in handles:
                handle.remove()
        if set(counts)!=set(layers) or len(outputs)<2:
            raise ValueError("Select at least two executed module calls. Missing: "+str(set(layers)-set(counts)))
        if logits.ndim!=1 or logits.numel()<2:
            raise ValueError("Classifier output must be [1, classes] with at least two logits.")
        prob=logits.softmax(0)
        idx=int(prob.argmax())
        return outputs,dict(label=str(classes[idx] if classes is not None else idx),score=float(prob[idx]))

    a,ca=capture(clean)
    b,cb=capture(perturbed)
    if [k for k,_ in a]!=[k for k,_ in b]:
        raise ValueError("Module calls differ between passes.")
    run=dict(version=1,model=name or type(model).__name__,method=method,
             note=note,predictions=[ca,cb],layers=[])
    if thumbnails:
        run["thumbnails"]=[_thumbnail(z) for z in (clean,perturbed)]
    for (key,x),(_,y) in zip(a,b):
        if x.shape!=y.shape:
            raise ValueError("Shape mismatch for "+key)
        diff=x.double()-y.double()
        layer=dict(name=key,shape=list(x.shape),
                   l2=float(torch.linalg.vector_norm(diff)),linf=float(diff.abs().max()))
        if maps:
            layer["map"]=_map(x,y)
        run["layers"].append(layer)
    payload=json.dumps(run,allow_nan=False,separators=(",",":"))
    if len(payload)>10*1024*1024:
        raise ValueError("File exceeds 10 MiB. Use fewer layers or set maps=False.")
    Path(out).write_text(payload,encoding="utf-8")
    return run


if __name__=="__main__":
    import argparse
    from PIL import Image
    from torchvision import models, transforms as T
    parser=argparse.ArgumentParser(description="Compare two aligned images using ResNet-50.")
    parser.add_argument("clean")
    parser.add_argument("perturbed")
    parser.add_argument("--out",default="run.json")
    parser.add_argument("--no-previews",action="store_true",help="Omit thumbnails and activation maps.")
    args=parser.parse_args()
    weights=models.ResNet50_Weights.IMAGENET1K_V2
    net=models.resnet50(weights=weights).eval()
    resize=T.Compose([T.Resize(232),T.CenterCrop(224),T.ToTensor()])
    normalize=T.Normalize([.485,.456,.406],[.229,.224,.225])
    def load(path):
        with Image.open(path) as image:
            return resize(image.convert("RGB")).unsqueeze(0)
    export_pair(net,load(args.clean),load(args.perturbed),
                ["relu","layer1","layer2","layer3","layer4","fc"],args.out,
                name="ResNet-50",classes=weights.meta['categories'],preprocess=normalize,
                thumbnails=not args.no_previews,maps=not args.no_previews,
                note="ImageNet-1K V2. Both images resized to shorter side 232 and center-cropped to 224.")
    print("Saved",args.out)
