const NAMES = new Set(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "SHELL", "USER", "LOGNAME", "VIRTUAL_ENV", "LD_LIBRARY_PATH",
  "DYLD_LIBRARY_PATH", "DYLD_FALLBACK_LIBRARY_PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE", "APPDATA",
  "LOCALAPPDATA", "PROGRAMDATA", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
  "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "NODE_ENV"]);
/** Settings of Python, Docling and the model libraries it loads. */
const PREFIXES = /^(LC_|XDG_|PYTHON|PYENV_|CONDA_|DOCLING_|HF_|HUGGINGFACE_|TRANSFORMERS_|TORCH_|PYTORCH_|EASYOCR_|TESSDATA_|OMP_|MKL_|OPENBLAS_|CUDA_|NVIDIA_|FONTCONFIG_)/;
const SECRET = /TOKEN|KEY|SECRET|PASSW|CREDENTIAL/;

/** What a parser of untrusted files gets from the environment: how to run, and no provider key or database URL. */
export function parserEnv(env: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name, value]) => {
    const upper = name.toUpperCase();
    return value !== undefined && (NAMES.has(upper) || PREFIXES.test(upper)) && !SECRET.test(upper);
  })) as NodeJS.ProcessEnv;
}
