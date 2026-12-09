#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gera certidões FICTÍCIAS (nascimento e casamento) para a massa do teste de carga do OCR.

- Todos os dados são inventados (Faker pt_BR). CPFs com dígito verificador INVÁLIDO de propósito e a
  marcação "DOCUMENTO FICTÍCIO ... SEM VALOR LEGAL" no rodapé de cada página.
- Coerência interna para o OCR não recusar por inconsistência: emissão posterior ao registro, matrícula
  com ano/livro/folha/termo iguais aos campos e dígito verificador calculado (módulo 11, padrão CNJ).
- --marcacao discreta (padrão): só o rodapé. --marcacao forte: também aviso no topo, "Fictício" no
  cartório/endereço/local e, na condição carimbo, marca d'água "CÓPIA DE TESTE" e carimbo "CARTÓRIO FICTÍCIO".
- Cobre as condições de qualidade do relatório anterior: PDF nativo, digitalizado (bom/médio/ruim),
  foto (boa/ruim/péssima), carimbo e marca d'água, rotação, dobras, fax e multidocumento
  (nativo e digitalizado), em PDF, JPG e PNG.
- Nome dos arquivos: <tipo>__<categoria>__<n>.<ext>  (lido por ferramentas/gerar-manifest.mjs)

Uso:
    python ferramentas/gerar_sinteticas.py --quantidade 104
    python ferramentas/gerar_sinteticas.py --quantidade 26 --condicoes foto_boa,fax --semente 7
    python ferramentas/gerar_sinteticas.py --marcacao forte
Requer: pip install pillow faker
"""
import argparse
import datetime as dt
import functools
import io
import json
import os
import random
import re
import sys
import unicodedata

try:
    from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont
except ImportError:
    sys.exit("Falta a biblioteca Pillow. Instale com:  python -m pip install pillow faker")
try:
    from faker import Faker
except ImportError:
    sys.exit("Falta a biblioteca Faker. Instale com:  python -m pip install pillow faker")

AVISO = "DOCUMENTO FICTÍCIO PARA TESTE - SEM VALOR LEGAL"
RODAPE = "DOCUMENTO FICTÍCIO GERADO AUTOMATICAMENTE PARA TESTE DE SOFTWARE - SEM VALOR LEGAL"
MARCACAO = {"nivel": "discreta"}  # definido por --marcacao
TIPOS = ["nascimento", "casamento"]
CONDICOES = [
    ("pdf_nativo", ["pdf"]),
    ("digitalizado_bom", ["pdf", "jpg"]),
    ("digitalizado_medio", ["pdf", "jpg"]),
    ("digitalizado_ruim", ["pdf", "jpg"]),
    ("foto_boa", ["jpg", "pdf"]),
    ("foto_ruim", ["jpg", "pdf"]),
    ("foto_pessima", ["jpg", "pdf"]),
    ("carimbo_marca_dagua", ["pdf", "png"]),
    ("rotacionado", ["pdf", "jpg"]),
    ("dobras", ["pdf", "jpg"]),
    ("fax", ["pdf", "png"]),
    ("multidocumento_nativo", ["pdf"]),
    ("multidocumento_digitalizado", ["pdf"]),
]
MUNICIPIOS_PE = [
    "Recife", "Olinda", "Jaboatão dos Guararapes", "Paulista", "Caruaru", "Petrolina", "Cabo de Santo Agostinho",
    "Camaragibe", "Garanhuns", "Vitória de Santo Antão", "Igarassu", "São Lourenço da Mata", "Serra Talhada",
    "Arcoverde", "Gravatá", "Goiana", "Carpina", "Palmares", "Belo Jardim", "Santa Cruz do Capibaribe",
]
OUTRAS = [("João Pessoa", "PB"), ("Maceió", "AL"), ("Natal", "RN"), ("Fortaleza", "CE"), ("Salvador", "BA"), ("São Paulo", "SP")]
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
REGIMES = ["Comunhão parcial de bens", "Comunhão universal de bens", "Separação total de bens", "Participação final nos aquestos"]
LOCAIS_FORTE = ["Maternidade Fictícia Santa Luzia", "Hospital Fictício São Gabriel", "Hospital Municipal Fictício", "Domicílio", "Maternidade Fictícia Nossa Senhora"]
LOCAIS = ["Hospital Municipal", "Maternidade Municipal", "Hospital Regional", "Domicílio", "Unidade Mista de Saúde"]


def forte():
    return MARCACAO["nivel"] == "forte"

DPI = 150
MM = DPI / 25.4  # pixels por milímetro
PT_MM = 0.3528  # 1 ponto tipográfico em mm


# ----------------------------------------------------------------------------- números por extenso
UNID = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze",
        "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"]
DEZ = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"]
CEN = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"]


def extenso(n):
    if n < 20:
        return UNID[n]
    if n < 100:
        d, u = divmod(n, 10)
        return DEZ[d] + ("" if u == 0 else " e " + UNID[u])
    if n == 100:
        return "cem"
    if n < 1000:
        c, r = divmod(n, 100)
        return CEN[c] + ("" if r == 0 else " e " + extenso(r))
    m, r = divmod(n, 1000)
    pre = "mil" if m == 1 else extenso(m) + " mil"
    if r == 0:
        return pre
    if r < 100 or r % 100 == 0:
        return pre + " e " + extenso(r)
    return pre + " " + extenso(r)


def data_extenso(d):
    dia = "primeiro" if d.day == 1 else extenso(d.day)
    return f"{dia} de {MESES[d.month - 1]} de {extenso(d.year)}".upper()


# ----------------------------------------------------------------------------- dados fictícios
def cpf_ficticio(rnd):
    n = [rnd.randint(0, 9) for _ in range(9)]
    s = sum(v * p for v, p in zip(n, range(10, 1, -1)))
    d1 = (s * 10 % 11) % 10
    s = sum(v * p for v, p in zip(n + [d1], range(11, 1, -1)))
    d2 = (s * 10 % 11) % 10
    d2 = (d2 + rnd.randint(1, 9)) % 10  # dígito verificador propositalmente inválido
    t = "".join(map(str, n))
    return f"{t[:3]}.{t[3:6]}.{t[6:9]}-{d1}{d2}"


def dv_matricula(base30):
    """Dígitos verificadores da matrícula de certidão (módulo 11, pesos de 32 para baixo; resto 10 vira 1)."""
    def calc(s):
        soma = sum(int(d) * p for d, p in zip(s, range(32, 32 - len(s), -1)))
        r = soma * 10 % 11
        return 1 if r == 10 else r
    d1 = calc(base30)
    d2 = calc(base30 + str(d1))
    return f"{d1}{d2}"


def matricula(rnd, ano, tipo_livro):
    """CNS(6) acervo(2)=01 serviço(2)=55 ano(4) tipo do livro(1) livro(5) folha(3) termo(7) DV(2)."""
    livro, folha, termo = rnd.randint(1, 450), rnd.randint(1, 300), rnd.randint(1, 99999)
    cns = rnd.randint(100000, 199999)
    base = f"{cns}0155{ano}{tipo_livro}{livro:05d}{folha:03d}{termo:07d}"
    m = f"{cns} 01 55 {ano} {tipo_livro} {livro:05d} {folha:03d} {termo:07d} {dv_matricula(base)}"
    return m, f"{livro:05d}", f"{folha:03d}", f"{termo:07d}"


def municipio(rnd):
    if rnd.random() < 0.85:
        return rnd.choice(MUNICIPIOS_PE), "PE"
    return rnd.choice(OUTRAS)


class Nomes:
    """Nomes completos sem prefixos (o Faker às vezes gera "Dr.", "Sra."...)."""

    def __init__(self, fake):
        self.f = fake

    def _sobrenomes(self):
        return f"{self.f.last_name()} {self.f.last_name()}"

    def masculino(self):
        return f"{self.f.first_name_male()} {self._sobrenomes()}"

    def feminino(self):
        return f"{self.f.first_name_female()} {self._sobrenomes()}"

    def qualquer(self):
        return self.masculino() if self.f.random.random() < 0.5 else self.feminino()


def data_entre(rnd, ini, fim):
    return ini + dt.timedelta(days=rnd.randint(0, (fim - ini).days))


def cartorio(rnd, fake, registro):
    n = Nomes(fake)
    mun, uf = (rnd.choice(MUNICIPIOS_PE), "PE") if rnd.random() < 0.9 else rnd.choice(OUTRAS)
    # emissão (2ª via) sempre depois do registro
    emissao = data_entre(rnd, registro + dt.timedelta(days=1), max(registro + dt.timedelta(days=2), dt.date(2026, 11, 30)))
    if forte():
        nome = f"Cartório Fictício do {rnd.randint(1, 12)}º Ofício de Registro Civil das Pessoas Naturais"
        endereco = f"Rua Fictícia {fake.last_name()}, {rnd.randint(10, 999)} - Centro - {mun}/{uf}"
    else:
        nome = f"Cartório {fake.last_name()} - Registro Civil das Pessoas Naturais"
        logradouro = rnd.choice(["Rua", "Rua", "Avenida", "Travessa", "Praça"])
        endereco = f"{logradouro} {fake.first_name()} {fake.last_name()}, {rnd.randint(10, 999)} - Centro - {mun}/{uf}"
    return {"nome": nome, "comarca": f"Comarca de {mun} - {uf}", "uf": uf, "oficial": n.qualquer(), "endereco": endereco, "emissao": emissao}


def dados_nascimento(rnd, fake):
    n = Nomes(fake)
    sexo = rnd.choice(["MASCULINO", "FEMININO"])
    nome = (n.masculino() if sexo == "MASCULINO" else n.feminino()).upper()
    nasc = data_entre(rnd, dt.date(1950, 1, 1), dt.date(2025, 12, 31))
    reg = nasc + dt.timedelta(days=rnd.randint(1, 60))
    mun_n, uf_n = municipio(rnd)
    mat, livro, folha, termo = matricula(rnd, reg.year, 1)
    pai, mae = n.masculino(), n.feminino()
    linhas = [
        [("NOME", nome, 180)],
        [("CPF", cpf_ficticio(rnd), 55), ("MATRÍCULA", mat, 125)],
        [("DATA DE NASCIMENTO POR EXTENSO", data_extenso(nasc), 180)],
        [("DIA", f"{nasc.day:02d}", 25), ("MÊS", f"{nasc.month:02d}", 25), ("ANO", str(nasc.year), 30),
         ("HORA", f"{rnd.randint(0, 23):02d}:{rnd.randint(0, 59):02d}", 30), ("SEXO", sexo, 70)],
        [("NATURALIDADE", f"{mun_n} - {uf_n}".upper(), 90), ("MUNICÍPIO DE REGISTRO E UNIDADE DA FEDERAÇÃO", f"{mun_n} - {uf_n}".upper(), 90)],
        [("LOCAL DE NASCIMENTO", rnd.choice(LOCAIS_FORTE if forte() else LOCAIS).upper(), 180)],
        [("FILIAÇÃO", f"{pai.upper()}\n{mae.upper()}", 180)],
        [("AVÓS", f"PATERNOS: {n.masculino().upper()} E {n.feminino().upper()}\n"
                  f"MATERNOS: {n.masculino().upper()} E {n.feminino().upper()}", 180)],
        [("GÊMEO", "NÃO", 30), ("NOME E MATRÍCULA DO(S) GÊMEO(S)", "-", 150)],
        [("DATA DO REGISTRO POR EXTENSO", data_extenso(reg), 180)],
        [("NÚMERO DA DECLARAÇÃO DE NASCIDO VIVO", f"{rnd.randint(10, 99)}-{rnd.randint(10000000, 99999999)}-{rnd.randint(0, 9)}", 90),
         ("LIVRO", livro, 30), ("FOLHA", folha, 30), ("TERMO", termo, 30)],
        [("AVERBAÇÕES / ANOTAÇÕES A ACRESCER", "NADA CONSTA.", 180)],
        [("ANOTAÇÕES VOLUNTÁRIAS DE CADASTRO", "-", 180)],
    ]
    return {"titulo": "CERTIDÃO DE NASCIMENTO", "linhas": linhas, "cartorio": cartorio(rnd, fake, reg)}


def dados_casamento(rnd, fake):
    n = Nomes(fake)
    c1, c2 = n.masculino(), n.feminino()
    sob = c1.split()[-1]
    dn1 = data_entre(rnd, dt.date(1950, 1, 1), dt.date(2004, 12, 31))
    dn2 = data_entre(rnd, dt.date(1950, 1, 1), dt.date(2004, 12, 31))
    cas = data_entre(rnd, max(dn1, dn2) + dt.timedelta(days=365 * 18), dt.date(2026, 10, 31))
    m1, u1 = municipio(rnd)
    m2, u2 = municipio(rnd)
    mat, livro, folha, termo = matricula(rnd, cas.year, 2)
    linhas = [
        [("NOMES", f"{c1.upper()}\n{c2.upper()}", 180)],
        [("CPF", f"{cpf_ficticio(rnd)}  /  {cpf_ficticio(rnd)}", 75), ("MATRÍCULA", mat, 105)],
        [("PRIMEIRO CÔNJUGE: NOME APÓS O CASAMENTO", c1.upper(), 120), ("DATA DE NASCIMENTO", dn1.strftime("%d/%m/%Y"), 60)],
        [("NACIONALIDADE E NATURALIDADE", f"BRASILEIRO, NATURAL DE {m1.upper()} - {u1}", 180)],
        [("FILIAÇÃO DO PRIMEIRO CÔNJUGE", f"{n.masculino().upper()}\n{n.feminino().upper()}", 180)],
        # acrescenta o sobrenome do cônjuge (não substitui: evita "ROCHA DA ALVES")
        [("SEGUNDO CÔNJUGE: NOME APÓS O CASAMENTO", (c2 if c2.endswith(sob) else f"{c2} {sob}").upper(), 120), ("DATA DE NASCIMENTO", dn2.strftime("%d/%m/%Y"), 60)],
        [("NACIONALIDADE E NATURALIDADE", f"BRASILEIRA, NATURAL DE {m2.upper()} - {u2}", 180)],
        [("FILIAÇÃO DO SEGUNDO CÔNJUGE", f"{n.masculino().upper()}\n{n.feminino().upper()}", 180)],
        [("DATA DO REGISTRO DO CASAMENTO POR EXTENSO", data_extenso(cas), 180)],
        [("REGIME DE BENS", rnd.choice(REGIMES).upper(), 105), ("LIVRO", livro, 25), ("FOLHA", folha, 25), ("TERMO", termo, 25)],
        [("AVERBAÇÕES / ANOTAÇÕES A ACRESCER", "NADA CONSTA.", 180)],
    ]
    return {"titulo": "CERTIDÃO DE CASAMENTO", "linhas": linhas, "cartorio": cartorio(rnd, fake, cas)}


# ----------------------------------------------------------------------------- telas (imagem e PDF)
@functools.lru_cache(maxsize=64)
def fonte(estilo, px):
    nomes = {
        "regular": ["arial.ttf", "Arial.ttf", "DejaVuSans.ttf", "LiberationSans-Regular.ttf"],
        "negrito": ["arialbd.ttf", "Arial Bold.ttf", "DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf"],
    }[estilo]
    pastas = [os.path.join(os.environ.get("WINDIR", "C:/Windows"), "Fonts"), "/usr/share/fonts/truetype/dejavu",
              "/usr/share/fonts/truetype/liberation", "/Library/Fonts", "/System/Library/Fonts/Supplemental"]
    for n in nomes:
        for p in pastas:
            c = os.path.join(p, n)
            if os.path.exists(c):
                return ImageFont.truetype(c, px)
        try:
            return ImageFont.truetype(n, px)
        except OSError:
            pass
    return ImageFont.load_default(size=px)


class TelaImagem:
    def __init__(self):
        self.img = Image.new("RGB", (int(210 * MM), int(297 * MM)), "white")
        self.d = ImageDraw.Draw(self.img)

    def largura(self, s, tam, estilo="regular"):
        return self.d.textlength(s, font=fonte(estilo, max(6, int(tam * PT_MM * MM)))) / MM

    def texto(self, x, y, s, tam=10, estilo="regular", cor=(0, 0, 0), alinhar="esq"):
        f = fonte(estilo, max(6, int(tam * PT_MM * MM)))
        w = self.d.textlength(s, font=f)
        px = x * MM - (w / 2 if alinhar == "centro" else w if alinhar == "dir" else 0)
        self.d.text((px, y * MM), s, font=f, fill=cor)

    def ret(self, x, y, w, h, esp=0.25, cor=(0, 0, 0)):
        self.d.rectangle([x * MM, y * MM, (x + w) * MM, (y + h) * MM], outline=cor, width=max(1, round(esp * MM)))

    def linha(self, x1, y1, x2, y2, esp=0.25, cor=(0, 0, 0)):
        self.d.line([x1 * MM, y1 * MM, x2 * MM, y2 * MM], fill=cor, width=max(1, round(esp * MM)))


# Larguras da Helvetica (AFM padrão, unidades de 1/1000 do corpo) para ASCII 32..126.
_HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
         556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
         667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
         556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]


def _largura_helv(s, tam, negrito):
    total = 0
    for ch in s:
        base = unicodedata.normalize("NFD", ch)[0]
        o = ord(base)
        total += _HELV[o - 32] if 32 <= o <= 126 else 556
    return total * tam / 1000 * (1.06 if negrito else 1.0)


class TelaPdf:
    """PDF nativo (com camada de texto real), escrito à mão: sem dependências."""

    PT = 72 / 25.4  # pontos por mm

    def __init__(self):
        self.paginas = []
        self.nova_pagina()

    def nova_pagina(self):
        self.ops = []
        self.paginas.append(self.ops)

    def largura(self, s, tam, estilo="regular"):
        return _largura_helv(s, tam, estilo == "negrito") / self.PT

    @staticmethod
    def _esc(s):
        b = s.encode("cp1252", errors="replace")
        return b.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")

    def texto(self, x, y, s, tam=10, estilo="regular", cor=(0, 0, 0), alinhar="esq"):
        w = _largura_helv(s, tam, estilo == "negrito")
        X = x * self.PT - (w / 2 if alinhar == "centro" else w if alinhar == "dir" else 0)
        Y = 842 - y * self.PT - tam * 0.85
        r, g, b = (c / 255 for c in cor)
        f = b"/F2" if estilo == "negrito" else b"/F1"
        self.ops.append(b"BT " + f + b" %.2f Tf %.3f %.3f %.3f rg %.2f %.2f Td (" % (tam, r, g, b, X, Y) + self._esc(s) + b") Tj ET")

    def ret(self, x, y, w, h, esp=0.25, cor=(0, 0, 0)):
        r, g, b = (c / 255 for c in cor)
        self.ops.append(b"%.2f w %.3f %.3f %.3f RG %.2f %.2f %.2f %.2f re S" % (esp * self.PT, r, g, b, x * self.PT, 842 - (y + h) * self.PT, w * self.PT, h * self.PT))

    def linha(self, x1, y1, x2, y2, esp=0.25, cor=(0, 0, 0)):
        r, g, b = (c / 255 for c in cor)
        self.ops.append(b"%.2f w %.3f %.3f %.3f RG %.2f %.2f m %.2f %.2f l S" % (esp * self.PT, r, g, b, x1 * self.PT, 842 - y1 * self.PT, x2 * self.PT, 842 - y2 * self.PT))

    def salvar(self, caminho):
        objs = []
        n_pag = len(self.paginas)
        # 1 catálogo, 2 páginas, 3 fonte normal, 4 fonte negrito, depois (página, conteúdo) para cada página
        kids = " ".join(f"{5 + 2 * i} 0 R" for i in range(n_pag))
        objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {n_pag} >>".encode())
        objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
        for i, ops in enumerate(self.paginas):
            conteudo = b"\n".join(ops)
            objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {6 + 2 * i} 0 R >>".encode())
            objs.append(b"<< /Length %d >>\nstream\n" % len(conteudo) + conteudo + b"\nendstream")
        saida = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = []
        for i, o in enumerate(objs):
            offsets.append(len(saida))
            saida += f"{i + 1} 0 obj\n".encode() + o + b"\nendobj\n"
        xref = len(saida)
        saida += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
        for off in offsets:
            saida += f"{off:010d} 00000 n \n".encode()
        saida += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
        with open(caminho, "wb") as f:
            f.write(saida)


def desenhar(tela, doc):
    cinza = (90, 90, 90)
    tela.ret(8, 6, 194, 285, 0.6)
    tela.ret(9.5, 7.5, 191, 282, 0.2)
    if forte():
        tela.texto(199, 9, AVISO, 6.5, "negrito", (160, 0, 0), "dir")
    tela.texto(105, 14, "REPÚBLICA FEDERATIVA DO BRASIL", 13, "negrito", alinhar="centro")
    tela.texto(105, 21, "REGISTRO CIVIL DAS PESSOAS NATURAIS", 10, alinhar="centro")
    tela.texto(105, 29, doc["titulo"], 16, "negrito", alinhar="centro")
    y = 42
    for linha in doc["linhas"]:
        n_l = max(len(v.split("\n")) for _, v, _ in linha)
        h = 11 + (n_l - 1) * 4.6
        x = 15
        for rot, val, larg in linha:
            tela.ret(x, y, larg, h, 0.25)
            tela.texto(x + 1.5, y + 1.2, rot, 6.5, cor=cinza)
            for k, parte in enumerate(val.split("\n")):
                tam = 10
                while tam > 6.5 and tela.largura(parte, tam, "negrito") > larg - 3:
                    tam -= 0.5
                tela.texto(x + 1.5, y + 5.2 + k * 4.6, parte, tam, "negrito")
            x += larg
        y += h + 1.6
    c = doc["cartorio"]
    y = max(y + 3, 214)
    tela.ret(15, y, 180, 50, 0.3)
    tela.texto(18, y + 3, c["nome"], 9, "negrito")
    tela.texto(18, y + 9, c["comarca"].upper(), 8.5)
    tela.texto(18, y + 14, f"Oficial: {c['oficial']}", 8.5)
    tela.texto(18, y + 19, c["endereco"], 8)
    tela.texto(18, y + 26, f"UF do cartório: {c['uf']}", 8.5)
    tela.texto(18, y + 31, f"Data de emissão: {c['emissao'].strftime('%d/%m/%Y')}", 9, "negrito")
    tela.linha(110, y + 42, 188, y + 42, 0.3)
    tela.texto(149, y + 43.5, "Assinatura do(a) Oficial(a)" + (" - fictícia" if forte() else ""), 7, cor=cinza, alinhar="centro")
    # rodapé sempre presente: identifica o documento como fictício em qualquer nível de marcação
    tela.texto(105, 286, RODAPE, 7 if forte() else 6.5, "negrito", (160, 0, 0) if forte() else (70, 70, 70), "centro")


# ----------------------------------------------------------------------------- degradações
def ruido(img, sigma):
    n = Image.effect_noise(img.size, sigma).convert(img.mode if img.mode in ("RGB", "L") else "RGB")
    return ImageChops.add(img, n, scale=1.0, offset=-128)


def jpeg(img, q):
    b = io.BytesIO()
    img.convert("RGB").save(b, "JPEG", quality=q)
    b.seek(0)
    return Image.open(b).convert("RGB")


def escalar(img, f):
    return img.resize((max(1, int(img.width * f)), max(1, int(img.height * f))), Image.LANCZOS)


def iluminacao(img, lo, hi, rnd):
    # Vinheta com centro de luz aleatório: claro no centro da luz, escurecendo para as bordas.
    W, H = img.size
    g = Image.radial_gradient("L").resize((W * 2, H * 2))
    cx, cy = int(W * rnd.uniform(0.3, 0.7)), int(H * rnd.uniform(0.3, 0.7))
    g = g.crop((W - cx, H - cy, 2 * W - cx, 2 * H - cy))
    g = g.point(lambda v: int(hi - (hi - lo) * v / 255))
    return ImageChops.multiply(img, Image.merge("RGB", [g, g, g]))


def _resolver(a, b):
    n = len(b)
    m = [list(a[i]) + [b[i]] for i in range(n)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(m[r][c]))
        m[c], m[p] = m[p], m[c]
        for r in range(n):
            if r != c and m[r][c] != 0:
                f = m[r][c] / m[c][c]
                m[r] = [x - f * y for x, y in zip(m[r], m[c])]
    return [m[i][n] / m[i][i] for i in range(n)]


def coef_perspectiva(saida, entrada):
    a, b = [], []
    for (x, y), (X, Y) in zip(saida, entrada):
        a.append([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.append(X)
        a.append([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.append(Y)
    return _resolver(a, b)


def digitalizar(img, rnd, nivel):
    p = {"bom": (0.6, 6, 0.3, 1.05, 1.0, 1.0, 90), "medio": (1.3, 12, 0.7, 0.9, 1.0, 0.8, 60), "ruim": (2.6, 22, 1.2, 0.75, 1.1, 0.55, 35)}[nivel]
    ang, sig, blur, contr, brilho, esc, q = p
    g = img.convert("L").convert("RGB")
    g = g.rotate(rnd.uniform(-ang, ang), resample=Image.BICUBIC, fillcolor="white")
    g = ImageEnhance.Contrast(g).enhance(contr)
    g = ImageEnhance.Brightness(g).enhance(brilho)
    g = ruido(g, sig).filter(ImageFilter.GaussianBlur(blur))
    if nivel == "ruim":
        d = ImageDraw.Draw(g)
        for _ in range(250):
            x, y = rnd.randint(0, g.width), rnd.randint(0, g.height)
            d.ellipse([x, y, x + rnd.randint(1, 3), y + rnd.randint(1, 3)], fill=(rnd.randint(30, 90),) * 3)
    return jpeg(escalar(g, esc), q)


def fotografar(img, rnd, nivel):
    p = {"boa": (0.035, 200, 1.0, 140), "ruim": (0.08, 140, 1.8, 100), "pessima": (0.12, 70, 3.2, 65)}[nivel]
    desloc, lo, blur, largura_final = p
    W, H = img.size
    fundo = rnd.choice([(92, 64, 51), (60, 60, 65), (140, 120, 95), (200, 195, 185)])
    margem = int(W * 0.1)
    tela = Image.new("RGB", (W + 2 * margem, H + 2 * margem), fundo)
    tela = ruido(tela, 14)
    tela.paste(img, (margem, margem))
    Wt, Ht = tela.size
    j = lambda: rnd.uniform(-desloc, desloc)
    entrada = [(j() * Wt, j() * Ht), (Wt + j() * Wt, j() * Ht), (Wt + j() * Wt, Ht + j() * Ht), (j() * Wt, Ht + j() * Ht)]
    coef = coef_perspectiva([(0, 0), (Wt, 0), (Wt, Ht), (0, Ht)], entrada)
    f = tela.transform((Wt, Ht), Image.PERSPECTIVE, coef, Image.BICUBIC, fillcolor=fundo)
    f = iluminacao(f, lo, 255, rnd)
    if nivel != "boa":
        cast = Image.new("RGB", f.size, (255, 236, 200))
        f = ImageChops.multiply(f, cast)
    f = f.filter(ImageFilter.GaussianBlur(blur))
    if nivel == "pessima":
        f = f.filter(ImageFilter.BoxBlur(2))
        f = ImageEnhance.Brightness(f).enhance(0.75)
        f = ruido(f, 25)
    alvo = int(largura_final / 25.4 * 210)  # largura final em px (~dpi equivalente)
    f = escalar(f, alvo / f.width)
    return jpeg(f, {"boa": 85, "ruim": 55, "pessima": 30}[nivel])


def carimbar(img, rnd):
    base = img.convert("RGBA")
    W, H = base.size
    marca = Image.new("RGBA", base.size, (0, 0, 0, 0))
    dm = ImageDraw.Draw(marca)
    fm = fonte("negrito", int(W * 0.075))
    marca_txt, alfa = ("CÓPIA DE TESTE", 70) if forte() else ("SEGUNDA VIA", 45)
    for k in range(3):
        dm.text((W * 0.08, H * (0.22 + 0.27 * k)), marca_txt, font=fm, fill=(120, 120, 120, alfa))
    marca = marca.rotate(28, resample=Image.BICUBIC)
    base = Image.alpha_composite(base, marca)
    r = int(W * 0.11)
    car = Image.new("RGBA", (2 * r + 20, 2 * r + 20), (0, 0, 0, 0))
    dc = ImageDraw.Draw(car)
    azul = (30, 60, 160, 200)
    dc.ellipse([10, 10, 10 + 2 * r, 10 + 2 * r], outline=azul, width=6)
    dc.ellipse([30, 30, 2 * r - 10, 2 * r - 10], outline=azul, width=2)
    fc = fonte("negrito", int(r * 0.2))
    linhas_carimbo = ["CARTÓRIO", "FICTÍCIO", "TESTE", "SEM VALOR"] if forte() else ["PROTOCOLO", "RECEBIDO", f"{rnd.randint(1, 28):02d}/{rnd.randint(1, 12):02d}/2026", f"Nº {rnd.randint(1000, 9999)}"]
    for i, t in enumerate(linhas_carimbo):
        w = dc.textlength(t, font=fc)
        dc.text((r + 10 - w / 2, r - r * 0.45 + i * r * 0.26), t, font=fc, fill=azul)
    car = car.rotate(rnd.uniform(-25, 25), resample=Image.BICUBIC, expand=True)
    base.alpha_composite(car, (int(W * rnd.uniform(0.45, 0.62)), int(H * rnd.uniform(0.25, 0.5))))
    da = ImageDraw.Draw(base)
    x0, y0 = int(W * 0.58), int(H * 0.86)
    pts = [(x0 + i * 9, y0 + int(14 * __import__("math").sin(i * 0.9 + rnd.random()))) for i in range(30)]
    da.line(pts, fill=(20, 30, 110, 255), width=3)
    return digitalizar(base.convert("RGB"), rnd, "bom")


def dobrar(img, rnd):
    W, H = img.size
    ov = Image.new("L", img.size, 255)
    d = ImageDraw.Draw(ov)
    for yy in (H // 3, 2 * H // 3):
        yy += rnd.randint(-15, 15)
        d.rectangle([0, yy - 16, W, yy], fill=232)
        d.line([0, yy, W, yy + rnd.randint(-6, 6)], fill=140, width=3)
    xx = W // 2 + rnd.randint(-15, 15)
    d.rectangle([xx, 0, xx + 14, H], fill=236)
    d.line([xx, 0, xx + rnd.randint(-5, 5), H], fill=150, width=2)
    for _ in range(6):
        x1, y1 = rnd.randint(0, W), rnd.randint(0, H)
        d.line([x1, y1, x1 + rnd.randint(-200, 200), y1 + rnd.randint(-200, 200)], fill=205, width=2)
    ov = ov.filter(ImageFilter.GaussianBlur(3))
    f = ImageChops.multiply(img, Image.merge("RGB", [ov, ov, ov]))
    return digitalizar(f, rnd, "medio") if rnd.random() < 0.5 else fotografar(f, rnd, "boa")


def passar_fax(img, rnd, cab):
    g = img.convert("L")
    d = ImageDraw.Draw(g)
    d.text((40, 6), cab, font=fonte("regular", 20), fill=0)
    g = escalar(g, 0.64)
    g = ImageEnhance.Contrast(g).enhance(1.5)
    g = g.rotate(rnd.uniform(-0.8, 0.8), resample=Image.BICUBIC, fillcolor=255)
    b = g.convert("1")
    d = ImageDraw.Draw(b)
    for _ in range(rnd.randint(3, 8)):
        y = rnd.randint(0, b.height)
        d.line([0, y, b.width, y], fill=rnd.choice([0, 1]), width=1)
    return b


# ----------------------------------------------------------------------------- geração
def render_imagem(doc):
    t = TelaImagem()
    desenhar(t, doc)
    return t.img


def salvar_imagem(img, caminho, formato, q=88):
    if formato == "pdf":
        img.save(caminho, "PDF", resolution=DPI)
    elif formato == "jpg":
        img.convert("RGB").save(caminho, "JPEG", quality=q)
    else:
        img.save(caminho, "PNG", optimize=True)


def gerar_um(i, condicao, formato, tipo, rnd, fake, saida):
    novo = lambda t: dados_nascimento(rnd, fake) if t == "nascimento" else dados_casamento(rnd, fake)
    doc = novo(tipo)
    nome = os.path.join(saida, f"{tipo}__{condicao}__{i:04d}.{formato}")
    if condicao in ("pdf_nativo", "multidocumento_nativo"):
        t = TelaPdf()
        desenhar(t, doc)
        if condicao == "multidocumento_nativo":
            t.nova_pagina()
            desenhar(t, novo("casamento" if tipo == "nascimento" else "nascimento"))
        t.salvar(nome)
        return nome
    if condicao == "multidocumento_digitalizado":
        p1 = digitalizar(render_imagem(doc), rnd, "bom")
        p2 = digitalizar(render_imagem(novo("casamento" if tipo == "nascimento" else "nascimento")), rnd, "bom")
        p1.save(nome, "PDF", resolution=DPI, save_all=True, append_images=[p2])
        return nome
    img = render_imagem(doc)
    if condicao.startswith("digitalizado_"):
        img = digitalizar(img, rnd, condicao.split("_")[1])
    elif condicao.startswith("foto_"):
        img = fotografar(img, rnd, condicao.split("_")[1])
    elif condicao == "carimbo_marca_dagua":
        img = carimbar(img, rnd)
    elif condicao == "rotacionado":
        img = digitalizar(img, rnd, "bom").rotate(rnd.choice([90, 180, 270]), expand=True)
    elif condicao == "dobras":
        img = dobrar(img, rnd)
    elif condicao == "fax":
        img = passar_fax(img, rnd, f"FAX  {dt.date.today().strftime('%d/%m/%Y')}  {rnd.randint(8, 17):02d}:{rnd.randint(0, 59):02d}  P.01/01  TESTE")
    q = {"foto_boa": 85, "foto_ruim": 55, "foto_pessima": 30, "digitalizado_ruim": 40}.get(condicao, 88)
    salvar_imagem(img, nome, formato, q)
    return nome


def main():
    ap = argparse.ArgumentParser(description="Gera certidões fictícias para a massa do teste de carga do OCR.")
    ap.add_argument("--quantidade", type=int, default=104, help="número de arquivos (padrão 104 = 13 condições x 2 tipos x 4)")
    ap.add_argument("--saida", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "massa", "sinteticas"))
    ap.add_argument("--semente", type=int, default=20261209)
    ap.add_argument("--condicoes", default="", help="lista separada por vírgula (padrão: todas)")
    ap.add_argument("--limpar", action="store_true", help="apaga as sintéticas geradas antes (só arquivos no padrão tipo__categoria__n)")
    ap.add_argument("--marcacao", choices=["discreta", "forte"], default="discreta",
                    help="discreta (padrão): só o rodapé 'documento fictício'; forte: também aviso no topo, 'Fictício' nos dados e carimbo/marca d'água de teste")
    a = ap.parse_args()
    MARCACAO["nivel"] = a.marcacao

    conds = CONDICOES
    if a.condicoes:
        pedidas = [c.strip() for c in a.condicoes.split(",") if c.strip()]
        conds = [c for c in CONDICOES if c[0] in pedidas]
        if not conds:
            sys.exit(f"Nenhuma condição válida. Opções: {', '.join(c[0] for c in CONDICOES)}")
    os.makedirs(a.saida, exist_ok=True)
    if a.limpar:
        for n in os.listdir(a.saida):
            if re.match(r"^[a-z_]+__[a-z0-9_]+__\d+\.(pdf|jpg|png)$", n):
                os.remove(os.path.join(a.saida, n))
    rnd = random.Random(a.semente)
    fake = Faker("pt_BR")
    fake.seed_instance(a.semente)
    contagem = {}
    for i in range(a.quantidade):
        cond, formatos = conds[i % len(conds)]
        rodada = i // len(conds)
        tipo = TIPOS[rodada % 2]
        fmt = formatos[(rodada // 2) % len(formatos)]
        gerar_um(i, cond, fmt, tipo, rnd, fake, a.saida)
        contagem[cond] = contagem.get(cond, 0) + 1
        if (i + 1) % 10 == 0 or i + 1 == a.quantidade:
            print(f"  {i + 1}/{a.quantidade} gerados", flush=True)
    with open(os.path.join(a.saida, "_gerado.json"), "w", encoding="utf-8") as f:
        json.dump({"gerado_em": dt.datetime.now().isoformat(), "quantidade": a.quantidade, "semente": a.semente, "marcacao": a.marcacao, "por_condicao": contagem}, f, ensure_ascii=False, indent=2)
    print(f"Certidões fictícias geradas em {os.path.abspath(a.saida)}: {contagem}")


if __name__ == "__main__":
    main()
