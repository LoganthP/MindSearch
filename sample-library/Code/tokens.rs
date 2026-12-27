/// Splits a formula such as "3 * (4 + x)" into numbers, names and symbols.
#[derive(Debug, PartialEq)]
pub enum Token {
    Number(f64),
    Name(String),
    Symbol(char),
}

pub fn tokenize(input: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut chars = input.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_ascii_digit() {
            let mut s = String::new();
            while let Some(&d) = chars.peek() {
                if d.is_ascii_digit() || d == '.' { s.push(d); chars.next(); } else { break; }
            }
            out.push(Token::Number(s.parse().unwrap()));
        } else if c.is_alphabetic() {
            let mut s = String::new();
            while let Some(&d) = chars.peek() {
                if d.is_alphanumeric() { s.push(d); chars.next(); } else { break; }
            }
            out.push(Token::Name(s));
        } else {
            if !c.is_whitespace() { out.push(Token::Symbol(c)); }
            chars.next();
        }
    }
    out
}
