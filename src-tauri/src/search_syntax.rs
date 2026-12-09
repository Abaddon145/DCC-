use rusqlite::types::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueryTerm {
    pub field: Option<String>,
    pub value: String,
    pub excluded: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedQuery {
    pub groups: Vec<Vec<QueryTerm>>,
}

const FIELDS: &[&str] = &[
    "name", "tag", "desc", "category", "author", "software", "version", "format", "license",
    "source",
];

pub fn parse(raw: &str) -> Result<ParsedQuery, String> {
    let mut tokens = Vec::<String>::new();
    let mut token = String::new();
    let mut quoted = false;
    for ch in raw.trim().chars() {
        match ch {
            '"' => quoted = !quoted,
            '|' if !quoted => {
                if !token.trim().is_empty() {
                    tokens.push(token.trim().into());
                    token.clear();
                }
                tokens.push("|".into());
            }
            ch if ch.is_whitespace() && !quoted => {
                if !token.trim().is_empty() {
                    tokens.push(token.trim().into());
                    token.clear();
                }
            }
            _ => token.push(ch),
        }
    }
    if quoted {
        return Err("搜索语法错误：缺少结束引号".into());
    }
    if !token.trim().is_empty() {
        tokens.push(token.trim().into());
    }
    let mut groups = vec![Vec::new()];
    for mut token in tokens {
        if token == "|" {
            if groups.last().is_some_and(Vec::is_empty) {
                return Err("搜索语法错误：OR 两侧都需要条件".into());
            }
            groups.push(Vec::new());
            continue;
        }
        let excluded = token.starts_with('-');
        if excluded {
            token.remove(0);
        }
        if token.is_empty() {
            return Err("搜索语法错误：排除符号后缺少内容".into());
        }
        let (field, value) = if let Some((candidate, value)) = token.split_once(':') {
            let field = candidate.to_ascii_lowercase();
            if !FIELDS.contains(&field.as_str()) {
                return Err(format!("搜索字段不受支持：{candidate}"));
            }
            if value.trim().is_empty() {
                return Err(format!("搜索字段 {candidate}: 缺少内容"));
            }
            (Some(field), value.trim().to_string())
        } else {
            (None, token)
        };
        groups.last_mut().unwrap().push(QueryTerm {
            field,
            value,
            excluded,
        });
    }
    if groups.last().is_some_and(Vec::is_empty) && groups.len() > 1 {
        return Err("搜索语法错误：OR 后缺少条件".into());
    }
    Ok(ParsedQuery { groups })
}

pub fn simple_fts(query: &ParsedQuery) -> Option<&str> {
    let term = query.groups.first()?.first()?;
    (query.groups.len() == 1
        && query.groups[0].len() == 1
        && term.field.is_none()
        && !term.excluded)
        .then_some(term.value.as_str())
}

fn escape_like(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn term_sql(term: &QueryTerm, _language: &str, values: &mut Vec<Value>) -> Result<String, String> {
    let marker = format!("?{}", values.len() + 1);
    let (sql, bound) = match term.field.as_deref() {
        None if term.value.chars().count() >= 3 => (
            format!("a.id IN (SELECT asset_id FROM asset_search WHERE text MATCH {marker})"),
            format!("\"{}\"", term.value.replace('"', "\"\"")),
        ),
        None => (
            format!("a.id IN (SELECT asset_id FROM asset_search WHERE instr(lower(text), {marker}) > 0)"),
            term.value.to_lowercase(),
        ),
        Some(field) => {
            let needle = format!("%{}%", escape_like(&term.value.to_lowercase()));
            let expr = match field {
                "name" => format!("(lower(a.name) LIKE {marker} ESCAPE '\\' OR EXISTS(SELECT 1 FROM asset_localizations al WHERE al.asset_id=a.id AND lower(al.name) LIKE {marker} ESCAPE '\\'))"),
                "desc" => format!("(lower(a.description) LIKE {marker} ESCAPE '\\' OR EXISTS(SELECT 1 FROM asset_localizations al WHERE al.asset_id=a.id AND lower(al.description) LIKE {marker} ESCAPE '\\'))"),
                "category" => format!("lower(COALESCE(c.name,'')) LIKE {marker} ESCAPE '\\'"),
                "author" => format!("lower(a.author) LIKE {marker} ESCAPE '\\'"),
                "source" => format!("lower(a.source_url || ' ' || a.share_url) LIKE {marker} ESCAPE '\\'"),
                "license" => format!("(lower(a.license) LIKE {marker} ESCAPE '\\' OR EXISTS(SELECT 1 FROM asset_localizations al WHERE al.asset_id=a.id AND lower(al.license) LIKE {marker} ESCAPE '\\'))"),
                "tag" => format!("EXISTS(SELECT 1 FROM asset_localized_tags at JOIN localized_tags t ON t.id=at.tag_id WHERE at.asset_id=a.id AND lower(t.name) LIKE {marker} ESCAPE '\\')"),
                "software" => format!("EXISTS(SELECT 1 FROM json_each(a.dcc_tools_json) j WHERE lower(j.value) LIKE {marker} ESCAPE '\\')"),
                "version" => format!("EXISTS(SELECT 1 FROM json_each(a.versions_json) j WHERE lower(j.value) LIKE {marker} ESCAPE '\\')"),
                "format" => format!("EXISTS(SELECT 1 FROM json_each(a.formats_json) j WHERE lower(j.value) LIKE {marker} ESCAPE '\\')"),
                _ => return Err("搜索字段不受支持".into()),
            };
            (expr, needle)
        }
    };
    values.push(Value::Text(bound));
    Ok(if term.excluded {
        format!("NOT ({sql})")
    } else {
        sql
    })
}

pub fn sql(
    query: &ParsedQuery,
    language: &str,
    values: &mut Vec<Value>,
) -> Result<Option<String>, String> {
    if query.groups.is_empty() || query.groups[0].is_empty() {
        return Ok(None);
    }
    let mut groups = Vec::new();
    for group in &query.groups {
        let mut terms = Vec::new();
        for term in group {
            terms.push(term_sql(term, language, values)?);
        }
        groups.push(format!("({})", terms.join(" AND ")));
    }
    Ok(Some(format!("({})", groups.join(" OR "))))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_fields_phrases_or_and_exclusions() {
        let value = parse("name:\"desert dune\" tag:rock | -format:fbx").unwrap();
        assert_eq!(value.groups.len(), 2);
        assert_eq!(value.groups[0][0].value, "desert dune");
        assert!(value.groups[1][0].excluded);
    }
    #[test]
    fn rejects_unknown_fields_and_broken_quotes() {
        assert!(parse("nope:value").is_err());
        assert!(parse("\"broken").is_err());
    }
    #[test]
    fn compiles_fts_and_short_terms_without_correlated_subquery() {
        let parsed = parse("材质 unreal -format:fbx").unwrap();
        let mut values = Vec::new();
        let clause = sql(&parsed, "zh-CN", &mut values).unwrap().unwrap();
        assert!(clause.contains("instr(lower(text), ?1) > 0"));
        assert!(clause.contains("text MATCH ?2"));
        assert!(clause.contains(
            "NOT (EXISTS(SELECT 1 FROM json_each(a.formats_json) j WHERE lower(j.value) LIKE ?3"
        ));
        assert!(!clause.contains("sx.asset_id=a.id"));
        assert_eq!(values.len(), 3);
    }
}
