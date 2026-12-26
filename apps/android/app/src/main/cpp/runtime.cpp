#include <jni.h>
#include <node.h>
#include <cstring>
#include <string>
#include <vector>

extern "C" JNIEXPORT jint JNICALL
Java_com_sillyrealms_android_RuntimeService_startNode(JNIEnv* env, jobject, jstring entry, jint fd) {
    const char* path = env->GetStringUTFChars(entry, nullptr);
    if (!path) return 1;
    const std::string descriptor = std::to_string(fd);
    // Node can reuse the contiguous argv storage for its process title.
    const size_t pathSize = std::strlen(path) + 1;
    std::vector<char> storage(5 + pathSize + descriptor.size() + 1);
    char* argv[] = {storage.data(), storage.data() + 5, storage.data() + 5 + pathSize, nullptr};
    std::memcpy(argv[0], "node", 5);
    std::memcpy(argv[1], path, pathSize);
    std::memcpy(argv[2], descriptor.c_str(), descriptor.size() + 1);
    env->ReleaseStringUTFChars(entry, path);
    return node::Start(3, argv);
}
