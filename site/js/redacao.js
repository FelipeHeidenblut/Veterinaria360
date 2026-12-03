// O servidor exige autenticação antes de entregar o acervo editável e a caixa de entrada.
(() => {
  const raiz = document.getElementById("redacao");
  if (!raiz || document.body.dataset.servidor !== "sim") return;
  const { fields, names } = window.VetCampos;
  const secoes = { ...names, mensagens: "Mensagens" };
  const ordenar = (a, b) =>
    (b.date || "").localeCompare(a.date || "") ||
    a.title.localeCompare(b.title, "pt-BR");
  const slug = (texto) =>
    texto
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 96);
  let registros = [],
    mensagens = [],
    secao = "episodio",
    editando = null,
    alterado = false,
    ocupado = false;
  function el(tipo, texto, classe) {
    const no = document.createElement(tipo);
    if (texto !== undefined && texto !== null) no.textContent = texto;
    if (classe) no.className = classe;
    return no;
  }
  function botao(texto, acao, classe) {
    const b = el("button", texto, classe);
    b.type = "button";
    b.addEventListener("click", acao);
    return b;
  }
  const editor = el("div", null, "editor");
  const nav = el("nav", null, "editor-nav");
  nav.setAttribute("aria-label", "Seções da redação");
  const painel = el("div", null, "editor-panel");
  const aviso = el("p");
  aviso.setAttribute("role", "status");
  aviso.hidden = true;
  const conteudo = el("div");
  painel.append(aviso, conteudo);
  editor.append(nav, painel);
  raiz.replaceChildren(editor);
  function informar(texto, erro = false) {
    aviso.className = erro ? "form-error" : "notice";
    aviso.setAttribute("role", erro ? "alert" : "status");
    aviso.textContent = texto || "";
    aviso.hidden = !texto;
  }
  function podeSair() {
    return (
      !ocupado &&
      (!alterado || window.confirm("Descartar as alterações desta edição?"))
    );
  }
  window.addEventListener("beforeunload", (evento) => {
    if (alterado) {
      evento.preventDefault();
      evento.returnValue = "";
    }
  });
  async function json(url, opcoes = {}) {
    const r = await fetch(url, { cache: "no-store", ...opcoes });
    if (r.status === 401)
      throw Error("Sessão encerrada. Atualize a página e entre novamente.");
    const j = await r.json();
    if (!r.ok) throw Error(j.error || "Não foi possível concluir o pedido.");
    return j;
  }
  for (const [id, nome] of Object.entries(secoes)) {
    const b = botao(nome, () => {
      if (!podeSair()) return;
      secao = id;
      editando = null;
      alterado = false;
      informar("");
      lista();
    });
    b.dataset.secao = id;
    nav.append(b);
  }
  const backup = el("a", "Baixar cópia do acervo", "backup-link");
  backup.href = "./api/editorial?exportar=1";
  backup.download = "veterinaria360-acervo.json";
  nav.append(backup);
  async function recarregar() {
    if (ocupado) return;
    ocupado = true;
    informar("Carregando a redação…");
    try {
      const dados = await json("./api/editorial");
      registros = dados.entries;
      mensagens = dados.messages;
      informar("");
      lista();
    } catch (erro) {
      informar(erro.message, true);
      conteudo.replaceChildren(
        botao("Tentar novamente", recarregar, "line-link"),
      );
    } finally {
      ocupado = false;
    }
  }
  function lista() {
    conteudo.replaceChildren();
    nav
      .querySelectorAll("[data-secao]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.secao === secao)),
      );
    const topo = el("div", null, "editor-top");
    topo.append(
      el("h2", secao === "mensagens" ? "Mensagens recebidas" : names[secao]),
    );
    conteudo.append(topo);
    if (secao === "mensagens") {
      topo.append(botao("Atualizar", recarregar, "line-link"));
      if (!mensagens.length)
        conteudo.append(el("p", "Nenhuma mensagem recebida."));
      for (const m of mensagens) {
        const linha = el("article", null, "lead");
        const contato = el("a", m.email);
        contato.href = "mailto:" + encodeURIComponent(m.email);
        linha.append(
          el("small", new Date(m.created).toLocaleString("pt-BR")),
          el("h3", m.subject),
          el("strong", m.name),
          document.createTextNode(" · "),
          contato,
          el("p", m.message, "lead-message"),
        );
        conteudo.append(linha);
      }
      return;
    }
    if (!["pagina", "ajustes"].includes(secao)) {
      const botoesTopo = el("div", null, "edit-actions");
      botoesTopo.style.display = "flex";
      botoesTopo.style.gap = "0.75rem";
      botoesTopo.style.alignItems = "center";
      if (secao === "episodio")
        botoesTopo.append(botao("Importar em lote", abrirLote, "line-link"));
      botoesTopo.append(botao("Adicionar", () => abrir(), "btn btn-ink"));
      topo.append(botoesTopo);
    }
    const itens = registros.filter((e) => e.kind === secao).sort(ordenar);
    if (!itens.length)
      conteudo.append(
        el("p", "Use Adicionar para cadastrar o primeiro registro."),
      );
    for (const item of itens) {
      const linha = botao("", () => abrir(item), "editor-item"),
        nomes = el("span");
      const agendado =
        item.status === "publicado" &&
        item.publishAt &&
        Date.parse(item.publishAt) > Date.now();
      nomes.append(
        el("strong", item.title),
        el(
          "small",
          [item.date, agendado ? "agendado" : item.status]
            .filter(Boolean)
            .join(" · "),
        ),
      );
      linha.append(nomes, el("span", "Editar"));
      conteudo.append(linha);
    }
  }
  function abrirLote() {
    if (!podeSair()) return;
    editando = null;
    alterado = false;
    informar("");
    let cancelar = false;

    const form = el("form", null, "edit-form");
    const topo = el("div", null, "editor-top");
    topo.append(
      el("h2", "Importar episódios em lote"),
      botao(
        "Voltar",
        () => {
          if (ocupado) return;
          informar("");
          lista();
        },
        "line-link",
      ),
    );
    form.append(topo);

    const lblCanal = el("label", "Link do canal ou playlist do YouTube");
    const inputCanal = el("input");
    inputCanal.type = "url";
    inputCanal.placeholder =
      "https://www.youtube.com/@seucanal ou https://www.youtube.com/playlist?list=...";
    lblCanal.append(inputCanal);

    const blocoCanal = el("div", null, "import-control");
    blocoCanal.append(lblCanal);

    const lblLinks = el(
      "label",
      "Links dos vídeos do YouTube (um por linha — você pode colar direto ou carregar do canal/playlist acima)",
    );
    const areaLinks = el("textarea");
    areaLinks.rows = 8;
    areaLinks.placeholder =
      "https://www.youtube.com/watch?v=...\nhttps://www.youtube.com/watch?v=...";
    lblLinks.append(areaLinks);

    const btnCarregar = botao(
      "Carregar lista de vídeos",
      async () => {
        if (ocupado) return;
        const link = inputCanal.value.trim();
        if (!link) {
          informar("Cole o link do canal ou da playlist do YouTube.", true);
          return;
        }
        ocupado = true;
        btnCarregar.disabled = true;
        btnCarregar.textContent = "Buscando vídeos...";
        informar("Buscando vídeos do canal/playlist…");
        try {
          const res = await json(
            "./api/importar?lista=" + encodeURIComponent(link),
          );
          areaLinks.value = res.urls.join("\n");
          informar(
            `${res.total} vídeo(s) encontrado(s). Clique em "Iniciar importação" para cadastrá-los.`,
          );
        } catch (erro) {
          informar(erro.message, true);
        } finally {
          ocupado = false;
          btnCarregar.disabled = false;
          btnCarregar.textContent = "Carregar lista de vídeos";
        }
      },
      "line-link",
    );
    blocoCanal.append(btnCarregar);

    const lblStatus = el("label", "Situação inicial dos episódios importados");
    const selStatus = el("select");
    for (const [val, txt] of [
      ["rascunho", "rascunho (recomendado para revisão)"],
      ["publicado", "publicado (vai direto para o site)"],
    ]) {
      const opt = el("option", txt);
      opt.value = val;
      selStatus.append(opt);
    }
    lblStatus.append(selStatus);

    const acoes = el("div", null, "edit-actions");
    acoes.style.display = "flex";
    acoes.style.gap = "1rem";
    acoes.style.alignItems = "center";

    const btnIniciar = el("button", "Iniciar importação", "btn btn-ink");
    btnIniciar.type = "submit";
    const btnParar = botao(
      "Parar",
      () => {
        cancelar = true;
        btnParar.disabled = true;
        informar("Interrompendo após o vídeo atual…");
      },
      "line-link",
    );
    btnParar.disabled = true;
    acoes.append(btnIniciar, btnParar);

    const progresso = el("p");
    progresso.style.fontWeight = "600";
    const log = el("div");
    log.style.maxHeight = "260px";
    log.style.overflowY = "auto";
    log.style.fontSize = "0.9rem";
    log.style.lineHeight = "1.5";
    log.style.borderTop = "1px solid #d9d6cc";
    log.style.paddingTop = "0.75rem";
    log.hidden = true;

    form.append(blocoCanal, lblLinks, lblStatus, acoes, progresso, log);
    conteudo.replaceChildren(form);

    form.addEventListener("submit", async (evento) => {
      evento.preventDefault();
      if (ocupado) return;
      const linhas = [
        ...new Set(
          areaLinks.value
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean),
        ),
      ];
      if (!linhas.length) {
        informar("Informe pelo menos um link do YouTube.", true);
        return;
      }

      ocupado = true;
      cancelar = false;
      btnIniciar.disabled = true;
      btnCarregar.disabled = true;
      btnParar.disabled = false;
      log.hidden = false;
      log.replaceChildren();
      informar("");

      let importados = 0,
        pulados = 0,
        erros = 0;

      const registrarLinha = (texto, cor) => {
        const p = el("div", texto);
        if (cor) p.style.color = cor;
        log.prepend(p);
      };

      for (let i = 0; i < linhas.length; i++) {
        if (cancelar) break;
        const url = linhas[i];
        progresso.textContent = `Processando ${i + 1} de ${linhas.length} — Importados: ${importados} · Já existiam: ${pulados} · Erros: ${erros}`;
        try {
          const res = await json("./api/importar", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url, status: selStatus.value }),
          });
          if (res.skipped) {
            pulados++;
            registrarLinha(`• Pulado (já cadastrado): ${url}`, "#666");
          } else if (res.entry) {
            importados++;
            registros = [
              ...registros.filter((r) => r.id !== res.entry.id),
              res.entry,
            ];
            registrarLinha(`✓ Importado: ${res.entry.title}`, "#1d5e35");
          }
        } catch (erro) {
          erros++;
          registrarLinha(`✕ Erro em ${url}: ${erro.message}`, "#9b2226");
        }
      }

      progresso.textContent = `${cancelar ? "Interrompido" : "Concluído"} — Importados: ${importados} · Já existiam: ${pulados} · Erros: ${erros}`;
      informar(
        cancelar
          ? `Importação interrompida (${importados} novos episódios salvos).`
          : `Importação concluída: ${importados} novos episódios salvos no banco.`,
      );
      ocupado = false;
      btnIniciar.disabled = false;
      btnCarregar.disabled = false;
      btnParar.disabled = true;
    });
  }
  function horaLocal(iso) {
    if (!iso) return "";
    const data = new Date(iso);
    return new Date(data.getTime() - data.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  }
  function abrir(item) {
    if (!podeSair()) return;
    editando = item
      ? { ...item, publishAt: horaLocal(item.publishAt) }
      : {
          id: "",
          kind: secao,
          rev: 0,
          date: new Date().toISOString().slice(0, 10),
          status: "rascunho",
          scope: "Mundo",
          context: "Na Estrada",
        };
    alterado = false;
    informar("");
    desenharFormulario();
  }
  function elementoCampo(campo) {
    if (campo.type === "area") return el("textarea");
    if (campo.type === "select" || campo.type === "status") {
      const lista = el("select");
      if (!campo.required && campo.type !== "status") {
        const opt = el("option", "Selecione");
        opt.value = "";
        lista.append(opt);
      }
      const opcoes =
        campo.type === "status" ? ["rascunho", "publicado"] : campo.choices;
      for (const valor of opcoes || []) {
        const opt = el("option", valor);
        opt.value = valor;
        lista.append(opt);
      }
      return lista;
    }
    const input = el("input");
    input.type = ["date", "datetime-local", "email", "url"].includes(campo.type)
      ? campo.type
      : "text";
    return input;
  }
  function urlDeImagem(valor) {
    if (/^\/(imagens|midia)\/[\w.-]+$/.test(valor)) return "." + valor;
    try {
      const url = new URL(valor);
      return url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }
  function comUpload(bloco, input, campo) {
    bloco.className = "upload-control";
    const rotulo = el(
        "label",
        "Enviar JPEG, PNG ou WebP (até 6 MB)",
        "upload-file",
      ),
      arquivo = el("input");
    arquivo.type = "file";
    arquivo.accept = "image/jpeg,image/png,image/webp";
    rotulo.append(arquivo);
    const foto = el("img", null, "upload-preview");
    foto.alt = "Prévia da imagem";
    function atualizar() {
      const url = urlDeImagem(input.value);
      foto.hidden = !url;
      if (url) foto.src = url;
      else foto.removeAttribute("src");
    }
    input.addEventListener("input", atualizar);
    atualizar();
    arquivo.addEventListener("change", async () => {
      const selecionado = arquivo.files[0];
      if (!selecionado || ocupado) return;
      if (selecionado.size > 6000000) {
        informar("Use uma imagem de até 6 MB.", true);
        arquivo.value = "";
        return;
      }
      const form = input.form;
      ocupado = true;
      form.querySelector('[type="submit"]').disabled = true;
      try {
        const resultado = await json("./api/fotos", {
          method: "POST",
          headers: { "Content-Type": selecionado.type },
          body: selecionado,
        });
        input.value = resultado.url;
        editando[campo.key] = resultado.url;
        alterado = true;
        atualizar();
        informar("Imagem carregada. Salve o registro para usá-la.");
      } catch (erro) {
        informar(erro.message, true);
      } finally {
        ocupado = false;
        arquivo.value = "";
        form.querySelector('[type="submit"]').disabled = false;
      }
    });
    bloco.append(rotulo, foto);
  }
  function comMapa(bloco, input, form) {
    bloco.className = "editor-map";
    const mapa = el("div", null, "map-canvas"),
      foto = el("img"),
      ponto = el("i", null, "map-marker");
    mapa.append(foto, ponto);
    bloco.append(
      el(
        "p",
        "Clique no mapa ou informe as porcentagens horizontal e vertical.",
      ),
      mapa,
    );
    input.placeholder = "50,50";
    function atualizar() {
      const escala = form.elements.scope?.value || "Mundo";
      foto.src =
        "./mapas/" +
        ({ Brasil: "brasil", "São Paulo": "sao-paulo" }[escala] || "mundo") +
        ".svg";
      foto.alt = "Mapa de " + escala;
      const [x, y] = input.value.split(",").map(Number);
      ponto.hidden = !(
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        x >= 0 &&
        x <= 100 &&
        y >= 0 &&
        y <= 100
      );
      if (!ponto.hidden) {
        ponto.style.left = x + "%";
        ponto.style.top = y + "%";
      }
    }
    form.elements.scope?.addEventListener("change", atualizar);
    input.addEventListener("input", atualizar);
    atualizar();
    mapa.addEventListener("click", (evento) => {
      const b = mapa.getBoundingClientRect();
      if (!b.width || !b.height) return;
      input.value = [
        (evento.clientX - b.left) / b.width,
        (evento.clientY - b.top) / b.height,
      ]
        .map((v) => Math.max(0, Math.min(100, v * 100)).toFixed(2))
        .join(",");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  function comImportacao(bloco, input, campo, form) {
    bloco.className = "import-control";
    const btn = botao("Puxar dados do link", async () => {
      if (ocupado) return;
      const valor = input.value.trim();
      if (!valor) {
        informar("Cole um link ou ID antes de importar.", true);
        return;
      }
      ocupado = true;
      btn.disabled = true;
      const textoOriginal = btn.textContent;
      btn.textContent = "Buscando metadados...";
      const submit = form.querySelector('[type="submit"]');
      if (submit) submit.disabled = true;
      informar("Buscando metadados…");
      try {
        const dados = await json(
          "./api/importar?url=" + encodeURIComponent(valor),
        );
        const chaves = [
          "title",
          "slug",
          "date",
          "duration",
          "guest",
          "role",
          "tags",
          "summary",
          "body",
          "image",
          "seoTitle",
          "seoDescription",
          "youtube",
          "spotify",
        ];
        if (dados.title && !dados.slug) dados.slug = slug(dados.title);
        const jaPreenchidos = chaves.filter((k) => {
          if (k === campo.key) return false;
          if (k === "slug" && editando.id) return false;
          const novo = String(dados[k] || "").trim();
          const atual = String(form.elements[k]?.value || "").trim();
          return novo && atual && atual !== novo;
        });
        const sobrescrever =
          !jaPreenchidos.length ||
          window.confirm(
            "Alguns campos já estão preenchidos. Deseja sobrescrevê-los com os dados importados?\n(Clique em Cancelar para preencher apenas os campos vazios.)",
          );
        let preenchidos = 0;
        for (const k of chaves) {
          if (k === "slug" && editando.id) continue;
          const novo = String(dados[k] || "").trim();
          if (!novo) continue;
          const elCampo = form.elements[k];
          if (!elCampo) continue;
          const atual = String(elCampo.value || "").trim();
          if (k !== campo.key && atual && !sobrescrever) continue;
          elCampo.value = novo;
          editando[k] = novo;
          if (k === "image") {
            elCampo.dispatchEvent(new Event("input", { bubbles: true }));
          }
          preenchidos++;
        }
        if (preenchidos > 0) {
          alterado = true;
          informar(
            "Dados importados. Revise os campos antes de clicar em Salvar alterações.",
          );
        } else {
          informar("Nenhum dado novo foi encontrado para preencher.");
        }
      } catch (erro) {
        informar(erro.message, true);
      } finally {
        ocupado = false;
        btn.disabled = false;
        btn.textContent = textoOriginal;
        if (submit) submit.disabled = false;
      }
    }, "line-link");
    bloco.append(btn);
  }
  function desenharFormulario() {
    const form = el("form", null, "edit-form"),
      topo = el("div", null, "editor-top");
    topo.append(
      el("h2", editando.id ? "Editar registro" : "Novo registro"),
      botao(
        "Voltar",
        () => {
          if (!podeSair()) return;
          editando = null;
          alterado = false;
          informar("");
          lista();
        },
        "line-link",
      ),
    );
    form.append(topo);
    conteudo.replaceChildren(form);
    for (const campo of fields[secao]) {
      const bloco = el("div"),
        input = elementoCampo(campo),
        nome = "ed-" + campo.key;
      const label = el("label", campo.label);
      label.htmlFor = nome;
      input.name = campo.key;
      input.id = nome;
      input.required = !!campo.required;
      input.value = editando[campo.key] || "";
      if (campo.key === "slug" && editando.id) input.readOnly = true;
      if (input.tagName === "TEXTAREA") {
        input.rows = campo.key === "body" ? 7 : 4;
        input.maxLength = 12000;
      } else if (input.type === "text") input.maxLength = 1600;
      const temImportacao =
        secao === "episodio" && ["youtube", "spotify"].includes(campo.key);
      label.append(input);
      if (campo.type === "map" || campo.type === "image" || temImportacao) {
        bloco.append(label);
        form.append(bloco);
      } else form.append(label);
      input.addEventListener("input", () => {
        if (
          campo.key === "title" &&
          secao === "episodio" &&
          !editando.id &&
          (!editando.slug || editando.slug === slug(editando.title || ""))
        ) {
          editando.slug = slug(input.value);
          if (form.elements.slug) form.elements.slug.value = editando.slug;
        }
        editando[campo.key] = input.value;
        alterado = true;
      });
      if (campo.type === "map") comMapa(bloco, input, form);
      if (campo.type === "image") comUpload(bloco, input, campo);
      if (temImportacao) comImportacao(bloco, input, campo, form);
    }
    const acoes = el("div", null, "edit-actions"),
      salvar = el("button", "Salvar alterações", "btn btn-ink");
    salvar.type = "submit";
    acoes.append(salvar);
    if (editando.id && !["pagina", "ajustes"].includes(secao)) {
      const excluir = botao(
        "Excluir",
        async () => {
          if (ocupado) return;
          if (
            !window.confirm(
              `Tem certeza que deseja excluir "${editando.title || editando.id}"? Esta ação não pode ser desfeita.`,
            )
          )
            return;
          ocupado = true;
          salvar.disabled = true;
          excluir.disabled = true;
          informar("Excluindo registro…");
          try {
            await json(
              "./api/editorial?id=" + encodeURIComponent(editando.id),
              { method: "DELETE" },
            );
            registros = registros.filter((r) => r.id !== editando.id);
            editando = null;
            alterado = false;
            lista();
            informar("Registro excluído.");
          } catch (erro) {
            informar(erro.message, true);
          } finally {
            ocupado = false;
            salvar.disabled = false;
            excluir.disabled = false;
          }
        },
        "line-link",
      );
      excluir.style.color = "#9b2226";
      excluir.style.marginLeft = "1rem";
      acoes.append(excluir);
    }
    form.append(acoes);
    form.addEventListener("submit", async (evento) => {
      evento.preventDefault();
      if (ocupado || !form.reportValidity()) return;
      ocupado = true;
      salvar.disabled = true;
      informar("");
      try {
        const dados = {
          ...editando,
          ...Object.fromEntries(new FormData(form)),
        };
        if (!dados.id) {
          dados.id =
            secao === "episodio"
              ? slug(dados.slug || dados.title)
              : secao + "-" + crypto.randomUUID();
          if (registros.some((r) => r.id === dados.id))
            throw Error("Este endereço já existe. Escolha outro.");
        }
        if (dados.publishAt)
          dados.publishAt = new Date(dados.publishAt).toISOString();
        const { entry } = await json("./api/editorial", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(dados),
        });
        registros = [...registros.filter((r) => r.id !== entry.id), entry];
        editando = null;
        alterado = false;
        lista();
        informar("Alterações salvas.");
      } catch (erro) {
        informar(erro.message, true);
      } finally {
        ocupado = false;
        salvar.disabled = false;
      }
    });
  }
  recarregar();
})();
