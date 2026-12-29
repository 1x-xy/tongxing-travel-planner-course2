#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用 Python 标准库直接生成符合学术排版要求的 .docx（文本、表格、图片、页码全保留）。
   用法：python tools/build-docx.py  ->  课程大作业报告.docx """
import html
import os
import re
import struct
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MD = os.path.join(ROOT, '课程大作业报告.md')
OUT = os.path.join(ROOT, '课程大作业报告.docx')

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'


def esc(s):
    return html.escape(s, quote=False)


def run(text, bold=False, size=21, font='宋体', color='1E293B', mono=False):
    if not text:
        return ''
    rpr = '<w:rPr>'
    if mono:
        rpr += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="宋体"/>'
    else:
        rpr += '<w:rFonts w:ascii="%s" w:hAnsi="%s" w:eastAsia="%s"/>' % (font, font, font)
    if bold:
        rpr += '<w:b/>'
    rpr += '<w:color w:val="%s"/><w:sz w:val="%d"/><w:szCs w:val="%d"/></w:rPr>' % (color, size, size)
    return '<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % (rpr, esc(text))


def rich(text, size=21, color='1E293B'):
    """处理 **粗体** 与 `代码` 的行内格式。"""
    out = []
    pos = 0
    for m in re.finditer(r'(\*\*[^*]+\*\*|`[^`]+`)', text):
        if m.start() > pos:
            out.append(run(text[pos:m.start()], size=size, color=color))
        tok = m.group(0)
        if tok.startswith('**'):
            out.append(run(tok[2:-2], bold=True, size=size, color='0F3D39'))
        else:
            out.append(run(tok[1:-1], size=size - 2, color='0F4C46', mono=True))
        pos = m.end()
    if pos < len(text):
        out.append(run(text[pos:], size=size, color=color))
    return ''.join(out)


def para(content_runs, style=None, indent=False, align=None, page_break=False,
         space_before=0, space_after=120, line=360):
    ppr = '<w:pPr>'
    if style:
        ppr += '<w:pStyle w:val="%s"/>' % style
    if page_break:
        ppr += '<w:pageBreakBefore/>'
    if align:
        ppr += '<w:jc w:val="%s"/>' % align
    if indent:
        ppr += '<w:ind w:firstLine="420"/>'
    ppr += '<w:spacing w:before="%d" w:after="%d" w:line="%d" w:lineRule="auto"/>' % (
        space_before, space_after, line)
    ppr += '</w:pPr>'
    return '<w:p>%s%s</w:p>' % (ppr, content_runs)


def heading(text, level=1):
    if level == 1:
        return para(run(text, bold=True, size=30, font='黑体', color='0F4C46'),
                    indent=False, page_break=True, space_before=120, space_after=220, line=300)
    return para(run(text, bold=True, size=24, font='黑体', color='164E63'),
                indent=False, space_before=240, space_after=140, line=300)


def cell(text, header=False, width=4500):
    shd = '<w:shd w:val="clear" w:color="auto" w:fill="E6F2EF"/>' if header else ''
    tcpr = '<w:tcPr><w:tcW w:w="%d" w:type="dxa"/>%s<w:vAlign w:val="top"/></w:tcPr>' % (width, shd)
    p = para(rich(text, size=18, color='0F4C46' if header else '1E293B'),
             indent=False, space_after=40, line=280)
    return '<w:tc>%s%s</w:tc>' % (tcpr, p)


def table(rows):
    cols = len(rows[0])
    total = 9360
    widths = [total // cols] * cols
    widths[-1] += total - sum(widths)
    borders = ('<w:tblBorders>'
               + ''.join('<w:%s w:val="single" w:sz="6" w:space="0" w:color="B8CBD0"/>' % s
                         for s in ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'])
               + '</w:tblBorders>')
    tblpr = ('<w:tblPr><w:tblW w:w="%d" w:type="dxa"/>%s'
             '<w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/>'
             '<w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>'
             '</w:tblPr>') % (total, borders)
    grid = '<w:tblGrid>' + ''.join('<w:gridCol w:w="%d"/>' % w for w in widths) + '</w:tblGrid>'
    body = []
    for idx, r in enumerate(rows):
        trpr = '<w:trPr><w:tblHeader/></w:trPr>' if idx == 0 else ''
        body.append('<w:tr>%s%s</w:tr>' % (trpr, ''.join(
            cell(c, header=(idx == 0), width=widths[j]) for j, c in enumerate(r))))
    return '<w:tbl>%s%s%s</w:tbl>' % (tblpr, grid, ''.join(body))


def png_size(data):
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        w, h = struct.unpack('>II', data[16:24])
        return w, h
    return 1200, 700


def image_para(rel_id, data, caption):
    wpx, hpx = png_size(data)
    max_w = 9200000  # 约 25.5 cm EMU? 实际 1cm=360000 EMU；A4 内容宽 16cm=5760000 EMU
    max_w = 5760000
    max_h = 6800000
    scale = min(max_w / max(wpx, 1), max_h / max(hpx, 1))
    cx, cy = int(wpx * scale), int(hpx * scale)
    draw = (
        '<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
        '<wp:extent cx="%d" cy="%d"/><wp:docPr id="%d" name="Picture%d"/>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        '<pic:pic><pic:nvPicPr><pic:cNvPr id="%d" name="screenshot.png"/><pic:cNvPicPr/></pic:nvPicPr>'
        '<pic:blipFill><a:blip r:embed="%s"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%d" cy="%d"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
        '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>'
    ) % (cx, cy, int(re.sub(r'\D', '', rel_id)), int(re.sub(r'\D', '', rel_id)),
         int(re.sub(r'\D', '', rel_id)), rel_id, cx, cy)
    p1 = para('<w:r>' + draw + '</w:r>', align='center', indent=False, space_before=160, space_after=60, line=240)
    p2 = para(rich(caption, size=18, color='475569'), align='center', indent=False,
              space_before=0, space_after=220, line=280)
    return p1 + p2


def main():
    md = open(MD, encoding='utf-8').read()
    lines = md.splitlines()
    parts = []
    images = []   # (rel_id, path, caption)
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        if line.strip().startswith('```'):
            buf = []
            i += 1
            while i < n and not lines[i].strip().startswith('```'):
                buf.append(lines[i])
                i += 1
            i += 1
            txt = '\n'.join(buf)
            parts.append(para(run(txt, size=17, color='1E293B', mono=True),
                              indent=False, space_before=80, space_after=140, line=260))
            continue
        if line.strip().startswith('$$'):
            s = line.strip()
            if len(s) > 4 and s.endswith('$$'):
                formula = s[2:-2].strip()
                i += 1
            else:
                buf = [s[2:]]
                i += 1
                while i < n and not lines[i].strip().endswith('$$'):
                    buf.append(lines[i].strip())
                    i += 1
                if i < n:
                    buf.append(lines[i].strip().rstrip('$'))
                    i += 1
                formula = ' '.join(buf)
            parts.append(para(run(formula, size=20, color='0F3D39'),
                              align='center', indent=False, space_before=80, space_after=140, line=300))
            continue
        m = re.match(r'^!\[(.*?)\]\((.*?)\)\s*$', line.strip())
        if m:
            rel_id = 'rIdImg%d' % (len(images) + 1)
            rel_path, caption = m.group(2), m.group(1)
            images.append((rel_id, rel_path, caption))
            data = open(os.path.join(ROOT, rel_path), 'rb').read()
            parts.append(image_para(rel_id, data, caption))
            i += 1
            continue
        if line.strip().startswith('|') and i + 1 < n and re.match(r'^\s*\|[\s\-:|]+\|\s*$', lines[i + 1]):
            rows = [[c.strip() for c in line.strip().strip('|').split('|')]]
            i += 2
            while i < n and lines[i].strip().startswith('|'):
                rows.append([c.strip() for c in lines[i].strip().strip('|').split('|')])
                i += 1
            parts.append(table(rows))
            continue
        m = re.match(r'^(#{1,4})\s+(.*)$', line)
        if m:
            lvl, txt = len(m.group(1)), m.group(2).strip()
            if lvl == 1:
                i += 1
                continue
            if lvl == 2 and txt.startswith('摘要'):
                parts.append(para(rich('目录：一 问题背景与定义 · 二 总体架构与智能体设计 · 三 关键技术详述与选型对比 · '
                                       '四 功能设计与交互 · 五 验证与实验 · 六 伦理风险合规 · 七 运行截图 · '
                                       '八 总结与展望 · 九 参考文献 · 十 附录', size=19),
                                  indent=False, space_before=120, space_after=200, line=300))
            parts.append(heading(txt, 1 if lvl == 2 else 2))
            i += 1
            continue
        if line.strip() == '---' or not line.strip():
            i += 1
            continue
        if re.match(r'^\s*([-*]|\d+\.)\s+', line):
            items = []
            while i < n and re.match(r'^\s*([-*]|\d+\.)\s+', lines[i]):
                items.append(re.sub(r'^\s*([-*]|\d+\.)\s+', '', lines[i]))
                i += 1
            for k, item in enumerate(items, 1):
                bullet = ('%d. ' % k) if re.match(r'^\d+\.', line) else '• '
                parts.append(para(run(bullet, size=21, bold=True) + rich(item),
                                  indent=True, space_after=60))
            continue
        buf = [line.strip()]
        i += 1
        while i < n and lines[i].strip() and not re.match(
                r'^(#{1,4}\s|```|\$\$|\||!\[|[-*]\s|\d+\.\s|---)', lines[i].strip()):
            buf.append(lines[i].strip())
            i += 1
        text = ' '.join(buf)
        if text.startswith('班级：'):
            parts.append(para(rich(text, size=20, color='475569'), align='center',
                              indent=False, space_after=220))
            continue
        parts.append(para(rich(text), indent=True, space_after=120))

    # 在正文最前面插入封面（带分页）
    cover = (
        para(run('《人工智能原理与应用》课程大作业 · 选题二：旅游规划智能体', bold=True, size=24,
                 font='黑体', color='0F766E'), align='center', indent=False,
             space_before=2200, space_after=700, line=320)
        + para(run('基于大语言模型与约束求解的旅游规划智能体设计与实现', bold=True, size=44,
                   font='黑体', color='12332F'), align='center', indent=False,
               space_before=200, space_after=300, line=340)
        + para(run('系统设计与实验报告', size=24, font='黑体', color='475569'),
               align='center', indent=False, space_after=1400, line=300)
        + para(run('班级：数字经济2503班', size=22), align='center', indent=False, space_after=100)
        + para(run('学号：1025007569', size=22), align='center', indent=False, space_after=100)
        + para(run('姓名：夏国静', size=22), align='center', indent=False, space_after=100)
        + para(run('项目仓库：人工智能原理与应用-1025007569-夏国静-旅游规划智能体', size=20, color='475569'),
               align='center', indent=False, space_after=900)
        + para(run('2026 年 12 月 29 日', size=22, color='64748B'),
               align='center', indent=False, space_after=0)
        + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    )
    styles = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<w:styles xmlns:w="%s">'
              '<w:docDefaults><w:rPrDefault><w:rPr>'
              '<w:rFonts w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体"/>'
              '<w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
              '</w:styles>') % W
    footer = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<w:ftr xmlns:w="%s"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
              '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
              '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
              '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>') % W
    rels = ['<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
            '<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>']
    media = {}
    for idx, (rel_id, rel_path, _caption) in enumerate(images, 1):
        data = open(os.path.join(ROOT, rel_path), 'rb').read()
        name = 'image%d.png' % idx
        media['word/media/' + name] = data
        rels.append('<Relationship Id="%s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/%s"/>' % (rel_id, name))
    sect = ('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
            '<w:pgMar w:top="1134" w:right="1020" w:bottom="1134" w:left="1020" '
            'w:header="709" w:footer="709" w:gutter="0"/>'
            '<w:footerReference w:type="default" r:id="rIdFooter1"/></w:sectPr>')
    doc_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
               '<w:document xmlns:w="%s" xmlns:r="%s" xmlns:wp="%s" xmlns:a="%s" xmlns:pic="%s">'
               '<w:body>%s%s</w:body></w:document>') % (
                   W, R, WP, A, PIC, cover, ''.join(parts) + sect)
    rels_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + ''.join(rels) + '</Relationships>')
    root_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
                 '</Relationships>')
    ctypes = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
              '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
              '<Default Extension="xml" ContentType="application/xml"/>'
              '<Default Extension="png" ContentType="image/png"/>'
              '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
              '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
              '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
              '</Types>')
    core = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
            'xmlns:dc="http://purl.org/dc/elements/1.1/">'
            '<dc:title>基于大语言模型与约束求解的旅游规划智能体设计与实现</dc:title>'
            '<dc:creator>ZhuanZ</dc:creator></cp:coreProperties>')
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', ctypes)
        z.writestr('_rels/.rels', root_rels)
        z.writestr('docProps/core.xml', core)
        z.writestr('word/document.xml', doc_xml)
        z.writestr('word/styles.xml', styles)
        z.writestr('word/footer1.xml', footer)
        z.writestr('word/_rels/document.xml.rels', rels_xml)
        for name, data in media.items():
            z.writestr(name, data)
    print('已生成:', OUT)
    print('段落:', doc_xml.count('<w:p>'), '表格:', doc_xml.count('<w:tbl>'),
          '图片:', len(media), '大小:', round(os.path.getsize(OUT) / 1024), 'KB')


if __name__ == '__main__':
    main()
