"""Push a local Linux image using the selected Azure account and temporary Docker credentials."""
import argparse
import os
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument("subscription")
parser.add_argument("registry")
parser.add_argument("image")
args = parser.parse_args()

def output(*command):
    return subprocess.check_output(command, text=True).strip()

server = output("az", "acr", "show", "--subscription", args.subscription, "--name", args.registry, "--query", "loginServer", "-o", "tsv")
if not server.endswith(".azurecr.io"):
    raise ValueError("Unexpected registry host")
digest = output("docker", "image", "inspect", args.image, "-f", "{{.Id}}")
target = server + "/cerebro:" + digest.removeprefix("sha256:")[:12]
with tempfile.TemporaryDirectory(prefix="cerebro-acr-") as folder:
    host = output("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    env = dict(os.environ, DOCKER_CONFIG=folder, DOCKER_HOST=host)
    token = output("az", "acr", "login", "--subscription", args.subscription, "--name", args.registry,
                   "--expose-token", "--query", "accessToken", "-o", "tsv")
    subprocess.run(["docker", "login", server, "--username", "00000000-0000-0000-0000-000000000000",
                    "--password-stdin"], input=token+"\n", text=True, env=env, check=True)
    subprocess.run(["docker", "tag", args.image, target], env=env, check=True)
    subprocess.run(["docker", "push", target], env=env, check=True)
print(target)
