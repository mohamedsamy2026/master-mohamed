insert into public.grades(id,label,stage,sort_order) values
('first-preparatory','أولى إعدادي','المرحلة الإعدادية',1),('second-preparatory','ثانية إعدادي','المرحلة الإعدادية',2),('third-preparatory','ثالثة إعدادي','المرحلة الإعدادية',3),('first-secondary','أولى ثانوي','المرحلة الثانوية',4),('second-secondary','ثانية ثانوي','المرحلة الثانوية',5),('third-secondary','ثالثة ثانوي','المرحلة الثانوية',6)
on conflict(id) do update set label=excluded.label,stage=excluded.stage,sort_order=excluded.sort_order;
insert into public.payment_methods(id,name,account_number,support_whatsapp,is_active) values('vodafone-cash','Vodafone Cash',null,null,false) on conflict(id) do nothing;
insert into public.app_settings(key,value) values('telegram_url','""'::jsonb),('master_display_name','"الغازي في التاريخ"'::jsonb) on conflict(key) do nothing;
