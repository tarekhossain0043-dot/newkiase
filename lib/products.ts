export type Category = "All" | string;
export type Product = { id: number | string; name: string; category: Exclude<Category, "All">; brand: string; price: number; old?: number; rating: string; image: string; badge?: string; description: string; stock: number; sizes: string[]; sku: string; color: string; };
const sizeOptions = (category: Product["category"], i: number): string[] => category === "Shoes" ? ["EU 38","EU 39","EU 40","EU 41","EU 42","EU 43","EU 44"].filter((_,n)=>n >= (i%3===0?0:1)) : category === "Socks" ? ["S","M","L","Free Size"] : category === "Accessories" ? ["One Size"] : category === "Cosmetics" ? ["10 ml","30 ml","50 ml"] : category === "Hair & Body Care" ? ["100 ml","200 ml","400 ml"] : ["50 g","100 g","150 g"];
export const categories: Category[] = ["All", "Shoes", "Cosmetics", "Accessories", "Socks", "Shoe Care", "Hair & Body Care"];
const catalog: { category: Product["category"]; brands: string[]; names: string[]; images: string[]; base: number; description: string }[] = [
{category:"Shoes",brands:["UrbanStep","StreetForm","Skechers","NorthStar","StrideCo","WalkWay","Puma","Adidas","Bata","Apex"],names:["Everyday Runner Sneakers","Classic White Sneakers","Casual Canvas Shoes","Lightweight Sports Shoes","Leather Formal Shoes","Everyday Slip-ons","Retro Court Sneakers","Breathable Walking Shoes","Minimal Low-top Sneakers","Comfort Trainers","Urban Street Sneakers","Smart Office Loafers"],images:["photo-1542291026-7eec264c27ff","photo-1549298916-b41d501d3772","photo-1460353581641-37baddab0fa2","photo-1542291026-7eec264c27ff"],base:1890,description:"Comfortable everyday footwear. Check the product details and choose your size before ordering."},
{category:"Cosmetics",brands:["GlowLab","ColorMuse","Maybelline","L'Oréal","Nivea","The Ordinary","Garnier","Revlon","Lakme","BeautyNest"],names:["Daily Skin Care Set","Essential Makeup Kit","Hydrating Face Serum","Matte Lip Color","Gentle Face Cleanser","Daily Moisturizer","Vitamin C Brightening Serum","Soft Matte Foundation","Waterproof Mascara","Rose Lip Balm","Face Primer","Makeup Brush Set"],images:["photo-1608248543803-ba4f8c70ae0b","photo-1596462502278-27bfdc403348","photo-1571781926291-c477ebfd024b","photo-1556228720-195a672e8a03"],base:350,description:"Beauty and personal-care item. Check the packaging, ingredients and suitability before use."},
{category:"Accessories",brands:["Nexora Select","UrbanForm","CarryKind","StyleCraft","LeatherLane","DailyCarry","TrendLine","Classic Co.","ModeHouse","Everyday Edit"],names:["Everyday Crossbody Bag","Classic Belt & Wallet Set","Minimalist Wallet","Everyday Tote Bag","Compact Card Holder","Adjustable Casual Belt","Travel Organizer Pouch","Classic Sunglasses","Everyday Backpack","Slim Shoulder Bag","Keychain Accessory","Wrist Watch"],images:["photo-1548036328-c9fa89d128fa","photo-1627123424574-724758594e93","photo-1553062407-98eeb64c6a62","photo-1584917865442-de89df76afd3"],base:290,description:"A versatile accessory for daily use. Product colour and finish may vary slightly by screen."},
{category:"Socks",brands:["StepSoft","ComfortLoop","Bata","Apex","CottonDay","StrideCo","UrbanStep","DailyWear","SportFlex","SoftStep"],names:["Comfort Cotton Socks 3-Pack","Ankle Sports Socks","Classic Crew Socks","No-show Socks Set","Cushioned Running Socks","Formal Business Socks","Striped Casual Socks","Breathable Cotton Socks","Winter Warm Socks","Everyday Essentials Socks","Training Socks","Low-cut Sneaker Socks"],images:["photo-1586350977771-b3b0c4e","photo-1582966772680-860e372bb558","photo-1618354691373-d851c5c3a990"],base:120,description:"Everyday socks designed for comfort. Please check pack size and size details before checkout."},
{category:"Shoe Care",brands:["SoleCare","Kiwi","ShinePro","Saphir","Tarrago","UrbanStep Care","LeatherGuard","CleanKicks","FreshSole","StepShine"],names:["Premium Shoe Polish Kit","Shoe Cleaning Brush Set","Black Shoe Polish","Neutral Leather Cream","Sneaker Cleaning Foam","Shoe Deodorizer Spray","Leather Conditioner","White Sneaker Cleaner","Shoe Shine Cloth","Water Repellent Protector","Suede Cleaning Brush","Travel Shoe Care Kit"],images:["photo-1525966222134-fcfa99b8ae77","photo-1519741497674-611481863552","photo-1600185365483-26d7a4cc7519"],base:180,description:"Shoe-care product for maintaining footwear. Follow the manufacturer's label and test on a small area first."},
{category:"Hair & Body Care",brands:["FreshRoot","AromaDay","ActiveFresh","Dove","Sunsilk","Head & Shoulders","Pantene","Nivea","Lux","Herbal Essences"],names:["Daily Fresh Shampoo","Signature Body Spray","Sport Deodorant Spray","Moisture Care Shampoo","Refreshing Body Wash","Daily Conditioner","Fresh Citrus Body Spray","Anti-dandruff Shampoo","Nourishing Hair Oil","Gentle Hand & Body Lotion","Floral Body Mist","Daily Shower Gel"],images:["photo-1608248543803-ba4f8c70ae0b","photo-1594035910387-fea47794261f","photo-1547887538-e3a2f32cb1cc","photo-1608571423902-eed4a5ad8108"],base:240,description:"Personal-care product. Read ingredients, usage instructions and any allergy warnings on the product packaging."}
];
export const products: Product[] = catalog.flatMap((group, gi) => Array.from({length:60}, (_, i) => {
const brand = group.brands[i % group.brands.length]; const baseName = group.names[i % group.names.length];
return {id:gi*1000+i+1,category:group.category,brand,name:i < group.names.length ? baseName : baseName + " — " + ["Classic","Fresh","Premium","Daily","Active","Soft Touch","Pro","Essential","Edition","Plus"][Math.floor(i/group.names.length)%10] + " " + (Math.floor(i/group.names.length)+1),price:Math.round((group.base + (i%12)*97 + Math.floor(i/group.names.length)*45)/10)*10,old:i%5===0?Math.round((group.base+(i%12)*97+Math.floor(i/group.names.length)*45)*1.15/10)*10:undefined,rating:(4.3+(i%7)*0.1).toFixed(1),stock:i%11===0?0:(i*7)%24+1,sizes:sizeOptions(group.category,i),sku:"NX-"+(gi+1)+"-"+String(i+1).padStart(3,"0"),color:["Black","White","Beige","Navy","Mixed"][i%5],image:"https://images.unsplash.com/"+group.images[i%group.images.length]+"?auto=format&fit=crop&w=900&q=82",badge:i%13===0?"POPULAR":i%17===0?"NEW":undefined,description:group.description};
}));
export const categoryInfo: { name: Exclude<Category, "All">; img: string; desc: string }[] = [
{name:"Shoes",img:"photo-1542291026-7eec264c27ff",desc:"Step out in style"},{name:"Cosmetics",img:"photo-1596462502278-27bfdc403348",desc:"Your daily glow"},{name:"Accessories",img:"photo-1548036328-c9fa89d128fa",desc:"Finish the look"},{name:"Socks",img:"photo-1586350977771-b3b0c4e",desc:"Everyday comfort"},{name:"Shoe Care",img:"photo-1525966222134-fcfa99b8ae77",desc:"Keep them fresh"},{name:"Hair & Body Care",img:"photo-1547887538-e3a2f32cb1cc",desc:"Feel fresh daily"}];
export const formatPrice=(n:number)=>"৳"+n.toLocaleString("en-BD");


/** Gur is sold by weight; the catalogue price is the per-kilogram price. */
export const isGurProduct = (name: string, category = ""): boolean =>
  /gur|গুড়|গুড়|patali|পাটালি|খাঁটি\s*রস\s*কুটির/i.test(name + " " + category);

export const getGurWeightKg = (selection: string): number => {
  const value = String(selection || "").trim().toLowerCase();
  const match = value.match(/(\\d+(?:\\.\\d+)?)\\s*(?:kg|কেজি)\\b?/i);
  return match ? Math.max(0.1, Number(match[1]) || 1) : 1;
};

export const getSelectedProductPrice = (
  basePrice: number,
  name: string,
  category: string,
  selection: string,
  variantPriceDelta = 0,
): number => isGurProduct(name, category)
  ? basePrice * getGurWeightKg(selection)
  : basePrice + (Number(variantPriceDelta) || 0);
