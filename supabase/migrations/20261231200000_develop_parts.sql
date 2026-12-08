-- ใบ R&D: งานที่เป็นชุด (เสื้อ + กางเกง) แยกสเปกเป็นชิ้นใน items[].parts · ตรวจชื่อชิ้นและงานที่ต้องทำรายชิ้น
-- ใบรูปแบบเดิม (งานที่ต้องทำอยู่ที่ระดับงาน) ยังบันทึกได้ เผื่อเครื่องที่ยังเปิดหน้าเว็บรุ่นเก่า

create or replace function private.develop_check_spec(p_spec jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare it jsonb; pt jsonb; n int := 0; k int; v_parts int; v_product text; v_name text; v_label text;
begin
  if p_spec is null or jsonb_typeof(p_spec) <> 'object' then
    raise exception 'ข้อมูลใบสั่งงานไม่ถูกต้อง · โหลดหน้าใหม่แล้วกรอกอีกครั้ง' using errcode = '23514';
  end if;
  if pg_column_size(p_spec) > 60000 then
    raise exception 'ข้อความในใบยาวเกินไป · ย่อรายละเอียดให้สั้นลง' using errcode = '23514';
  end if;
  if jsonb_typeof(p_spec -> 'items') <> 'array' or jsonb_array_length(p_spec -> 'items') = 0 then
    raise exception 'ใส่งานอย่างน้อย 1 งาน' using errcode = '23514';
  end if;
  if jsonb_array_length(p_spec -> 'items') > 20 then
    raise exception 'ใบเดียวใส่ได้ไม่เกิน 20 งาน · แยกเป็นใบใหม่' using errcode = '23514';
  end if;
  for it in select value from jsonb_array_elements(p_spec -> 'items') loop
    n := n + 1;
    if jsonb_typeof(it) <> 'object' then
      raise exception 'ข้อมูลงานที่ % ไม่ถูกต้อง · ลบงานนี้แล้วใส่ใหม่', n using errcode = '23514';
    end if;
    v_product := btrim(coalesce(it ->> 'product', ''));
    if v_product = '' then
      raise exception 'งานที่ %: เลือกสินค้า (ไม่มีในรายการ เลือก "สินค้าใหม่" แล้วพิมพ์ชื่อ)', n using errcode = '23514';
    end if;
    if char_length(v_product) > 120 then
      raise exception 'งานที่ %: ชื่อสินค้ายาวเกิน 120 ตัวอักษร', n using errcode = '23514';
    end if;
    if not it ? 'parts' then
      if (jsonb_typeof(it -> 'tasks') is distinct from 'array' or jsonb_array_length(it -> 'tasks') = 0)
         and btrim(coalesce(it ->> 'task_other', '')) = '' then
        raise exception 'งานที่ %: เลือกงานที่ต้องทำอย่างน้อย 1 อย่าง หรือพิมพ์ในช่อง "งานอื่น"', n using errcode = '23514';
      end if;
      continue;
    end if;
    if jsonb_typeof(it -> 'parts') <> 'array' or jsonb_array_length(it -> 'parts') = 0 then
      raise exception 'ข้อมูลงานที่ % ไม่ถูกต้อง · ลบงานนี้แล้วใส่ใหม่', n using errcode = '23514';
    end if;
    v_parts := jsonb_array_length(it -> 'parts');
    if v_parts > 6 then
      raise exception 'งานที่ %: แยกได้ไม่เกิน 6 ชิ้น', n using errcode = '23514';
    end if;
    k := 0;
    for pt in select value from jsonb_array_elements(it -> 'parts') loop
      k := k + 1;
      if jsonb_typeof(pt) <> 'object' then
        raise exception 'ข้อมูลงานที่ % ไม่ถูกต้อง · ลบงานนี้แล้วใส่ใหม่', n using errcode = '23514';
      end if;
      v_name := btrim(coalesce(pt ->> 'name', ''));
      if v_parts > 1 and v_name = '' then
        raise exception 'งานที่ %: ใส่ชื่อชิ้นที่ % (เช่น เสื้อ กางเกง)', n, k using errcode = '23514';
      end if;
      if char_length(v_name) > 60 then
        raise exception 'งานที่ %: ชื่อชิ้นยาวเกิน 60 ตัวอักษร', n using errcode = '23514';
      end if;
      v_label := n || case when v_parts > 1 then ' ชิ้น' || v_name else '' end;
      if (jsonb_typeof(pt -> 'tasks') is distinct from 'array' or jsonb_array_length(pt -> 'tasks') = 0)
         and btrim(coalesce(pt ->> 'task_other', '')) = '' then
        raise exception 'งานที่ %: เลือกงานที่ต้องทำอย่างน้อย 1 อย่าง หรือพิมพ์ในช่อง "งานอื่น"', v_label using errcode = '23514';
      end if;
    end loop;
  end loop;
end $$;
revoke all on function private.develop_check_spec(jsonb) from public, anon, authenticated;
